import type {
  QBBook,
  QBQuestion,
  PaperConfig,
  PaperSection,
  PaperQuestion,
} from './questionBankTypes';
import {
  normalizeBengaliText,
  normalizeBoardId,
  normalizeCategoryType,
  toBnNum,
} from './questionBankService';

export type LayoutDesignId =
  | 'standard'
  | 'box_header'
  | 'color_banner'
  | 'two_col_press'
  | 'model_test'
  | 'madrasah_border'
  | 'minimal_clear';

export type SubjectType =
  | 'bangla'
  | 'english'
  | 'math'
  | 'science_social'
  | 'kids'
  | 'arabic_madrasah'
  | 'general';

export type ExamPatternId =
  | 'auto'
  | 'school_classic'
  | 'school_board_objective'
  | 'school_short_creative'
  | 'play_nursery'
  | 'primary_1_2'
  | 'primary_3_5'
  | 'noorani_board'
  | 'befaq_qawmi'
  | 'secondary_dakhil'
  | 'class_test';

export interface LayoutDesignOption {
  id: LayoutDesignId;
  labelBn: string;
  labelEn: string;
  descBn: string;
}

export interface ExamPatternOption {
  id: ExamPatternId;
  labelBn: string;
  labelEn: string;
}

export const LAYOUT_DESIGNS: LayoutDesignOption[] = [
  {
    id: 'standard',
    labelBn: 'সাদা-কালো ক্লাসিক',
    labelEn: 'Classic B&W',
    descBn: 'প্রচলিত ১-কলাম স্কুল ফরম্যাট, সম্পূর্ণ সাদা-কালো',
  },
  {
    id: 'box_header',
    labelBn: 'বক্স হেডার',
    labelEn: 'Box Header',
    descBn: 'লোগোসহ বক্স শিরোনাম ও সময়-সেট-পূর্ণমান স্ট্রিপ',
  },
  {
    id: 'color_banner',
    labelBn: 'রঙিন ব্যানার',
    labelEn: 'Color Banner',
    descBn: 'আকর্ষণীয় রঙিন টপ ব্যানার, সাদা লেখা ও লোগো',
  },
  {
    id: 'two_col_press',
    labelBn: 'বোর্ড স্টাইল (২-কলাম)',
    labelEn: 'Board 2-Col',
    descBn: 'বোর্ড ও হাইস্কুল ২-কলাম ছাপাখানা ফরম্যাট ও কোড বক্স',
  },
  {
    id: 'model_test',
    labelBn: 'মডেল টেস্ট',
    labelEn: 'Model Test',
    descBn: 'সেট ব্যাজসহ আধুনিক বক্স হেডার ও শিক্ষার্থীর নাম/রোল স্ট্রিপ',
  },
  {
    id: 'madrasah_border',
    labelBn: 'মাদরাসা বর্ডার',
    labelEn: 'Madrasah Border',
    descBn: 'নূরানী, কওমি ও আলিয়া দ্বৈত বর্ডার ও বিসমিল্লাহ ফরম্যাট',
  },
  {
    id: 'minimal_clear',
    labelBn: 'ক্লিয়ার / আধুনিক',
    labelEn: 'Minimal Modern',
    descBn: 'পরিচ্ছন্ন আধুনিক লাইন অ্যাকসেন্ট ও প্রশস্ত স্পেসিং',
  },
];

export const EXAM_PATTERNS: ExamPatternOption[] = [
  { id: 'auto', labelBn: 'অটো (শ্রেণি অনুযায়ী)', labelEn: 'Auto (By Class)' },
  {
    id: 'school_classic',
    labelBn: 'স্কুল আদর্শ স্টাইল (কবিতা → শব্দার্থ → বাক্য → শূন্যস্থান → প্রশ্ন)',
    labelEn: 'School Classic Style',
  },
  {
    id: 'school_board_objective',
    labelBn: 'স্কুল বোর্ড / অবজেক্টিভ স্টাইল (টিক ও শূন্যস্থান আগে)',
    labelEn: 'School Board / Objective Style',
  },
  {
    id: 'school_short_creative',
    labelBn: 'স্কুল সংক্ষিপ্ত / সৃজনশীল স্টাইল (কম বিভাগে দ্রুত প্রশ্ন)',
    labelEn: 'School Short / Creative Style',
  },
  { id: 'play_nursery', labelBn: 'প্লে / নার্সারি / কেজি', labelEn: 'Play / Nursery / KG' },
  { id: 'primary_1_2', labelBn: 'প্রাথমিক — ১ম ও ২য় শ্রেণি', labelEn: 'Primary (Class 1-2)' },
  { id: 'primary_3_5', labelBn: 'প্রাথমিক — ৩য় থেকে ৫ম শ্রেণি', labelEn: 'Primary (Class 3-5)' },
  { id: 'noorani_board', labelBn: 'নূরানী বোর্ড প্যাটার্ন', labelEn: 'Noorani Board Pattern' },
  { id: 'befaq_qawmi', labelBn: 'বেফাক / কওমি দারসে নিজামী', labelEn: 'Befaq / Qawmi' },
  { id: 'secondary_dakhil', labelBn: 'মাধ্যমিক ও দাখিল — ৬ষ্ঠ থেকে ১০ম', labelEn: 'Secondary / Dakhil (6-10)' },
  { id: 'class_test', labelBn: 'সাপ্তাহিক / ক্লাস টেস্ট', labelEn: 'Weekly / Class Test' },
];

export interface CategoryGroup {
  key: string;
  displayTitle: string;
  normalizedType: string;
  questions: QBQuestion[];
  isRtl: boolean;
}

const DEFAULT_CATEGORY_TITLES: Record<string, string> = {
  poem: 'কবির নামসহ কবিতার প্রথম ৮ লাইন লেখো।',
  mcq: 'সঠিক উত্তরে টিক (✓) চিহ্ন দাও।',
  fill_in_the_blanks: 'উপযুক্ত শব্দ দিয়ে শূন্যস্থান পূরণ করো।',
  true_false: 'সত্য / মিথ্যা নির্ণয় করো।',
  matching: 'বাম পাশের অংশের সাথে ডান পাশের অংশ মিল করো।',
  juktoborno: 'যুক্তবর্ণ ভেঙে একটি করে শব্দ গঠন করো।',
  antonym_synonym: 'বিপরীত / সমার্থক শব্দ লেখো।',
  rearrange: 'এলোমেলো বর্ণ / শব্দ সাজিয়ে লেখো।',
  word_meaning: 'নিচের শব্দগুলোর অর্থ লেখো।',
  sentence_making: 'নিচের শব্দগুলো দিয়ে বাক্য রচনা করো।',
  translation: 'অনুবাদ করো।',
  number_words: 'কথায় / সংখ্যায় লেখো।',
  geometry: 'চিত্রসহ সংজ্ঞা লেখো।',
  kids_letters_numbers: 'নিচের প্রশ্নগুলোর উত্তর লেখো।',
  math_solve: 'সমাধান করো।',
  grammar_translation: 'ব্যাকরণ ও অনুবাদ অংশের উত্তর দাও।',
  arabic_writing: 'আরবি হরফ ও ইবারত সুন্দর করে লেখো।',
  one_word: 'এক কথায় উত্তর দাও।',
  short_question: 'সংক্ষিপ্ত প্রশ্নগুলোর উত্তর দাও।',
  broad_question: 'রচনামূলক / বর্ণনামূলক প্রশ্নগুলোর উত্তর দাও।',
  general: 'নিচের প্রশ্নগুলোর উত্তর দাও।',
};

const SCHOOL_CLASSIC_PRIORITY: Record<SubjectType, string[]> = {
  bangla: [
    'poem',
    'word_meaning',
    'sentence_making',
    'fill_in_the_blanks',
    'juktoborno',
    'antonym_synonym',
    'rearrange',
    'one_word',
    'mcq',
    'true_false',
    'matching',
    'short_question',
    'broad_question',
    'general',
  ],
  english: [
    'word_meaning',
    'sentence_making',
    'fill_in_the_blanks',
    'rearrange',
    'matching',
    'true_false',
    'mcq',
    'translation',
    'grammar_translation',
    'short_question',
    'broad_question',
    'general',
  ],
  math: [
    'number_words',
    'fill_in_the_blanks',
    'mcq',
    'true_false',
    'math_solve',
    'short_question',
    'geometry',
    'broad_question',
    'general',
  ],
  science_social: [
    'mcq',
    'fill_in_the_blanks',
    'true_false',
    'matching',
    'one_word',
    'short_question',
    'broad_question',
    'general',
  ],
  kids: [
    'kids_letters_numbers',
    'rearrange',
    'fill_in_the_blanks',
    'number_words',
    'matching',
    'word_meaning',
    'math_solve',
    'one_word',
    'short_question',
    'general',
  ],
  arabic_madrasah: [
    'arabic_writing',
    'word_meaning',
    'sentence_making',
    'fill_in_the_blanks',
    'translation',
    'grammar_translation',
    'short_question',
    'broad_question',
    'general',
  ],
  general: [
    'poem',
    'word_meaning',
    'sentence_making',
    'fill_in_the_blanks',
    'juktoborno',
    'antonym_synonym',
    'rearrange',
    'number_words',
    'one_word',
    'mcq',
    'true_false',
    'matching',
    'translation',
    'math_solve',
    'geometry',
    'short_question',
    'broad_question',
    'general',
  ],
};

const SCHOOL_BOARD_OBJECTIVE_PRIORITY: string[] = [
  'mcq',
  'fill_in_the_blanks',
  'true_false',
  'matching',
  'one_word',
  'poem',
  'word_meaning',
  'sentence_making',
  'juktoborno',
  'antonym_synonym',
  'rearrange',
  'number_words',
  'translation',
  'grammar_translation',
  'math_solve',
  'geometry',
  'short_question',
  'broad_question',
  'general',
];

const PATTERN_CATEGORY_PRIORITY: Record<Exclude<ExamPatternId, 'auto'>, string[]> = {
  school_classic: SCHOOL_CLASSIC_PRIORITY.general,
  school_board_objective: SCHOOL_BOARD_OBJECTIVE_PRIORITY,
  school_short_creative: [
    'mcq',
    'fill_in_the_blanks',
    'true_false',
    'matching',
    'one_word',
    'word_meaning',
    'math_solve',
    'translation',
    'sentence_making',
    'poem',
    'short_question',
    'broad_question',
    'general',
  ],
  play_nursery: [
    'kids_letters_numbers',
    'rearrange',
    'fill_in_the_blanks',
    'number_words',
    'math_solve',
    'word_meaning',
    'arabic_writing',
    'matching',
    'one_word',
    'short_question',
    'mcq',
    'true_false',
    'general',
    'broad_question',
  ],
  primary_1_2: [
    'word_meaning',
    'fill_in_the_blanks',
    'kids_letters_numbers',
    'sentence_making',
    'true_false',
    'matching',
    'math_solve',
    'one_word',
    'short_question',
    'mcq',
    'arabic_writing',
    'broad_question',
    'general',
  ],
  primary_3_5: [
    'mcq',
    'fill_in_the_blanks',
    'true_false',
    'matching',
    'word_meaning',
    'sentence_making',
    'one_word',
    'math_solve',
    'grammar_translation',
    'short_question',
    'broad_question',
    'arabic_writing',
    'general',
  ],
  noorani_board: [
    'arabic_writing',
    'word_meaning',
    'fill_in_the_blanks',
    'sentence_making',
    'kids_letters_numbers',
    'math_solve',
    'true_false',
    'mcq',
    'one_word',
    'short_question',
    'broad_question',
    'grammar_translation',
    'general',
  ],
  befaq_qawmi: [
    'word_meaning',
    'grammar_translation',
    'sentence_making',
    'arabic_writing',
    'short_question',
    'broad_question',
    'fill_in_the_blanks',
    'true_false',
    'mcq',
    'one_word',
    'general',
  ],
  secondary_dakhil: [
    'mcq',
    'short_question',
    'broad_question',
    'grammar_translation',
    'math_solve',
    'word_meaning',
    'fill_in_the_blanks',
    'one_word',
    'true_false',
    'arabic_writing',
    'general',
  ],
  class_test: [
    'mcq',
    'fill_in_the_blanks',
    'word_meaning',
    'kids_letters_numbers',
    'math_solve',
    'one_word',
    'short_question',
    'broad_question',
    'true_false',
    'sentence_making',
    'arabic_writing',
    'general',
  ],
};

/**
 * Detect whether a text block is predominantly Arabic or Urdu (RTL).
 */
export function hasArabicOrUrdu(text?: string): boolean {
  if (!text) return false;
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  if (!arabicMatches || arabicMatches.length < 4) return false;
  const bengaliOrLatin = text.match(/[\u0980-\u09FFA-Za-z]/g);
  const otherLen = bengaliOrLatin ? bengaliOrLatin.length : 0;
  return arabicMatches.length >= otherLen * 0.45;
}

/**
 * Strip leading section numbers like "১।", "2.", "ক-বিভাগ: ১।" from a title.
 */
export function stripSectionNumberPrefix(title: string): string {
  return (title || '')
    .trim()
    .replace(/^(?:[ক-হ]-বিভাগ\s*[:：-]?\s*)?/u, '')
    .replace(/^[০-৯0-9]+\s*[।.)\-:]\s*/u, '')
    .trim();
}

/**
 * Clean authentic DB category_type for display while keeping the real Bengali/English phrasing.
 */
export function cleanCategoryTitle(raw?: string, fallbackNorm?: string): string {
  const cleaned = stripSectionNumberPrefix((raw || '').trim());
  if (!cleaned) {
    return DEFAULT_CATEGORY_TITLES[fallbackNorm || 'general'] || DEFAULT_CATEGORY_TITLES.general;
  }
  // If DB stored a raw snake_case code like "mcq", turn it into clean Bangla heading
  if (/^[a-z_]+$/.test(cleaned) && DEFAULT_CATEGORY_TITLES[cleaned]) {
    return DEFAULT_CATEGORY_TITLES[cleaned];
  }
  return cleaned;
}

/**
 * Merge trivial punctuation / spelling variants of DB category labels
 * (e.g. "শূন্যস্থান পূরণ কর।" and "শূন্যস্থান পূরণ করো।") into a unified grouping key.
 */
export function mergeCategoryKey(raw?: string): string {
  const stripped = stripSectionNumberPrefix(raw || '');
  if (!stripped) return 'general';
  if (/^[a-z_]+$/.test(stripped)) return stripped;

  return normalizeBengaliText(stripped)
    .replace(/[।.,:;ঃ?!()[\]{}✓✔\-_]/g, ' ')
    .replace(/করো/g, 'কর')
    .replace(/লেখো/g, 'লেখ')
    .replace(/লিখো/g, 'লিখ')
    .replace(/দাও/g, 'দাও')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Seeded PRNG (mulberry32) for fast deterministic shuffling on "নতুন সেট".
 */
function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleArray<T>(items: T[], seed?: number): T[] {
  const arr = [...items];
  const rand = seed !== undefined ? createSeededRandom(seed) : Math.random;
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Group a book's real questions by their actual trimmed category_type (merging trivial punctuation variants).
 */
export function groupBookCategories(
  bookQuestions: QBQuestion[],
  chapterIds?: string[]
): CategoryGroup[] {
  const hasChapters = Boolean(
    chapterIds && chapterIds.length > 0 && !chapterIds.includes('all')
  );
  const filtered = hasChapters
    ? bookQuestions.filter((q) => chapterIds!.includes(q.chapter_id))
    : bookQuestions;
  const activePool = filtered.length > 0 ? filtered : bookQuestions;

  const groupMap = new Map<string, CategoryGroup>();

  for (const q of activePool) {
    const key = mergeCategoryKey(q.category_type);
    const norm = normalizeCategoryType(q.category_type);
    const display = cleanCategoryTitle(q.category_type, norm);

    const existing = groupMap.get(key);
    if (existing) {
      existing.questions.push(q);
      // Prefer a slightly cleaner/longer real Bengali title over a bare slug
      if (/^[a-z_]+$/.test(existing.displayTitle) && !/^[a-z_]+$/.test(display)) {
        existing.displayTitle = display;
      }
    } else {
      groupMap.set(key, {
        key,
        displayTitle: display,
        normalizedType: norm,
        questions: [q],
        isRtl: false,
      });
    }
  }

  const groups = Array.from(groupMap.values());
  groups.forEach((g) => {
    const sample = g.questions.slice(0, 6);
    const rtlCount = sample.filter((q) => hasArabicOrUrdu(q.question_text)).length;
    g.isRtl =
      (sample.length > 0 && rtlCount >= Math.ceil(sample.length * 0.5)) ||
      hasArabicOrUrdu(g.displayTitle);
  });

  return groups;
}

/**
 * Detect subject type from a book (and optional explicit subjectName) for subject-aware school ordering.
 */
export function detectSubjectType(book?: QBBook | null, subjectName?: string): SubjectType {
  const cls = normalizeBengaliText(book?.class_name || '');
  const combined = normalizeBengaliText(`${book?.title || ''} ${subjectName || ''}`);
  const boardNorm = normalizeBoardId(book?.board);

  const hasCls = (...terms: string[]) =>
    terms.some((t) => cls.includes(normalizeBengaliText(t)));
  const hasSub = (...terms: string[]) =>
    terms.some((t) => combined.includes(normalizeBengaliText(t)));

  if (
    hasCls('প্লে', 'play', 'নার্সারী', 'নার্সারি', 'nursery', 'kg', 'কেজি', 'প্রাক-প্রাথমিক', 'pre-primary')
  ) {
    return 'kids';
  }

  if (
    hasSub('বাংলা', 'আমার বাংলা বই', 'সাহিত্য', 'ব্যাকরণ', 'বাংলাদেশী বাংলা', 'bangla', 'bengali') &&
    !hasSub('বাংলাদেশ ও বিশ্বপরিচয়', 'বাংলাদেশ ও বিশ্বপরিচয়', 'বাংলাদেশ ও বিশ্ব')
  ) {
    return 'bangla';
  }

  if (hasSub('english', 'ইংরেজি', 'grammar', 'english for today')) {
    return 'english';
  }

  if (hasSub('গণিত', 'অঙ্ক', 'অংক', 'math', 'mathematics')) {
    return 'math';
  }

  if (
    hasSub(
      'বিজ্ঞান',
      'বাংলাদেশ ও বিশ্বপরিচয়',
      'বাংলাদেশ ও বিশ্বপরিচয়',
      'বাংলাদেশ ও বিশ্ব',
      'সমাজ',
      'ইসলাম ও নৈতিক',
      'হিন্দু ও নৈতিক',
      'খ্রিষ্টধর্ম',
      'বৌদ্ধধর্ম',
      'ধর্ম',
      'science',
      'social',
      'bgs'
    )
  ) {
    return 'science_social';
  }

  if (
    boardNorm === 'noorani_ctg' ||
    boardNorm === 'noorani_jatrabari' ||
    boardNorm === 'jamjam' ||
    boardNorm === 'salsabil_jamjam' ||
    boardNorm === 'befaq' ||
    boardNorm === 'kawmi' ||
    boardNorm === 'hayatul_ulya' ||
    boardNorm === 'hafizi' ||
    hasSub('আরবি', 'কুরআন', 'তাজবীদ', 'হাদীস', 'ফিকহ', 'উর্দু', 'ফারসি', 'আকায়েদ')
  ) {
    return 'arabic_madrasah';
  }

  return 'general';
}

/**
 * Auto-detect the most authentic Bangladeshi exam pattern from book board + class + title.
 */
export function detectPatternForBook(
  book: QBBook,
  targetMarks = 100
): Exclude<ExamPatternId, 'auto'> {
  const boardNorm = normalizeBoardId(book.board);
  const cls = normalizeBengaliText(book.class_name);
  const title = normalizeBengaliText(book.title);

  const hasCls = (...terms: string[]) =>
    terms.some((t) => cls.includes(normalizeBengaliText(t)));

  if (hasCls('প্লে', 'play', 'নার্সারী', 'নার্সারি', 'nursery', 'kg', 'কেজি', 'প্রাক-প্রাথমিক', 'pre-primary')) {
    return 'play_nursery';
  }

  if (boardNorm === 'befaq' || boardNorm === 'kawmi' || boardNorm === 'hayatul_ulya' || boardNorm === 'hafizi') {
    return 'befaq_qawmi';
  }

  if (
    boardNorm === 'noorani_ctg' ||
    boardNorm === 'noorani_jatrabari' ||
    boardNorm === 'jamjam' ||
    boardNorm === 'salsabil_jamjam' ||
    title.includes(normalizeBengaliText('নূরানী'))
  ) {
    return 'noorani_board';
  }

  if (
    hasCls('ষষ্ঠ', 'সপ্তম', 'অষ্টম', 'নবম', 'দশম', '৬ষ্ঠ', '৭ম', '৮ম', '৯ম', '১০ম', 'দাখিল', 'class 6', 'class 7', 'class 8', 'class 9', 'class 10', 'grade 6', 'o-level', 'ssc')
  ) {
    return 'secondary_dakhil';
  }

  // Default to authentic Bangladeshi School Classic Style for NCTB / English Medium Primary (Class 1–5)
  if (boardNorm === 'nctb' || boardNorm === 'english_medium') {
    return 'school_classic';
  }

  if (targetMarks <= 30) {
    return 'class_test';
  }

  if (hasCls('প্রথম', 'দ্বিতীয়', 'দ্বিতিয়', '১ম', '২য়', '২য়', 'class 1', 'class 2', 'grade 1', 'grade 2')) {
    return 'primary_1_2';
  }

  return 'primary_3_5';
}

function getDefaultPerQuestionMark(
  normType: string,
  pattern: Exclude<ExamPatternId, 'auto'>,
  targetMarks: number
): number {
  if (normType === 'mcq' || normType === 'fill_in_the_blanks' || normType === 'true_false') {
    return 1;
  }
  if (
    normType === 'word_meaning' ||
    normType === 'one_word' ||
    normType === 'sentence_making' ||
    normType === 'antonym_synonym' ||
    normType === 'rearrange' ||
    normType === 'number_words'
  ) {
    return targetMarks >= 100 ? 2 : 1;
  }
  if (normType === 'juktoborno' || normType === 'translation') {
    return targetMarks >= 100 ? 2 : 1;
  }
  if (normType === 'poem') {
    return targetMarks >= 100 ? 10 : targetMarks >= 50 ? 8 : 5;
  }
  if (normType === 'geometry') {
    return targetMarks >= 100 ? 5 : 4;
  }
  if (normType === 'kids_letters_numbers') {
    return targetMarks >= 50 ? 2 : 1;
  }
  if (normType === 'matching') {
    return 5;
  }
  if (normType === 'math_solve') {
    return targetMarks >= 100 ? 5 : targetMarks >= 50 ? 4 : 2;
  }
  if (normType === 'grammar_translation') {
    return pattern === 'befaq_qawmi' ? 5 : 2;
  }
  if (normType === 'short_question') {
    return pattern === 'befaq_qawmi' ? 4 : 2;
  }
  if (normType === 'broad_question') {
    if (pattern === 'befaq_qawmi') return targetMarks >= 100 ? 10 : 5;
    if (pattern === 'secondary_dakhil') return targetMarks >= 100 ? 10 : 5;
    return targetMarks >= 100 ? 10 : 5;
  }
  if (normType === 'arabic_writing') {
    return 5;
  }
  return 2;
}

function getIdealQuestionCount(
  normType: string,
  pattern: Exclude<ExamPatternId, 'auto'>,
  targetMarks: number,
  available: number
): number {
  let desired = 5;
  if (normType === 'mcq') {
    desired = targetMarks >= 100 ? 10 : targetMarks >= 50 ? 8 : 5;
  } else if (
    normType === 'fill_in_the_blanks' ||
    normType === 'true_false' ||
    normType === 'word_meaning' ||
    normType === 'antonym_synonym' ||
    normType === 'juktoborno' ||
    normType === 'rearrange' ||
    normType === 'number_words'
  ) {
    desired = targetMarks >= 100 ? 8 : targetMarks >= 50 ? 5 : 4;
  } else if (normType === 'matching' || normType === 'poem') {
    desired = 1;
  } else if (normType === 'geometry') {
    desired = targetMarks >= 100 ? 2 : 1;
  } else if (normType === 'broad_question') {
    if (pattern === 'befaq_qawmi') {
      desired = targetMarks >= 100 ? 6 : 4;
    } else if (pattern === 'school_short_creative') {
      desired = targetMarks >= 100 ? 4 : targetMarks >= 50 ? 2 : 1;
    } else {
      desired = targetMarks >= 100 ? 4 : targetMarks >= 50 ? 3 : 2;
    }
  } else if (normType === 'short_question' || normType === 'math_solve') {
    desired = targetMarks >= 100 ? 6 : targetMarks >= 50 ? 5 : 3;
  } else if (normType === 'kids_letters_numbers') {
    desired = targetMarks >= 50 ? 5 : 4;
  } else {
    desired = targetMarks >= 100 ? 5 : targetMarks >= 50 ? 4 : 3;
  }
  return Math.max(1, Math.min(desired, available));
}

function getTimeDuration(pattern: Exclude<ExamPatternId, 'auto'>, targetMarks: number): string {
  if (pattern === 'class_test' || targetMarks <= 20) return '৪০ মিনিট';
  if (targetMarks <= 30) return '১ ঘণ্টা';
  if (pattern === 'play_nursery') {
    return targetMarks <= 50 ? '১ ঘণ্টা ৩০ মিনিট' : '২ ঘণ্টা';
  }
  if (targetMarks <= 50) return '১ ঘণ্টা ৩০ মিনিট';
  if (targetMarks <= 75) return '২ ঘণ্টা';
  return '২ ঘণ্টা ৩০ মিনিট';
}

/**
 * Extract "যেকোনো Nটি" answer limit from an instruction_note (e.g. "যেকোনো ৫টি প্রশ্নের উত্তর দাও").
 */
function parseAnswerLimitFromNote(note?: string): number | null {
  if (!note) return null;
  const bnToEn = note.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  const match = bnToEn.match(/(?:যেকোনো|যে কোনো|any)\s*(\d+)/i);
  if (match && match[1]) {
    const n = parseInt(match[1], 10);
    if (!Number.isNaN(n) && n > 0) return n;
  }
  return null;
}

/**
 * Recalculate sequential Bangladeshi section numbering (১।, ২।, ৩।...),
 * marks_formula, section total_marks, and overall paper totalMarks.
 */
export function recalculatePaper(sections: PaperSection[]): {
  sections: PaperSection[];
  totalMarks: number;
} {
  let grandTotal = 0;

  const updated = sections.map((sec, idx) => {
    const cleanTitle = stripSectionNumberPrefix(sec.title);
    const numberedTitle = `${toBnNum(idx + 1)}। ${cleanTitle || 'নিচের প্রশ্নগুলোর উত্তর দাও।'}`;
    const qList = sec.questions || [];

    if (qList.length === 0) {
      return {
        ...sec,
        title: numberedTitle,
        total_marks: 0,
        marks_formula: '০',
      };
    }

    const marksArr = qList.map((q) => Math.max(0, Number(q.marks) || 1));
    const allSame = marksArr.every((m) => m === marksArr[0]);
    const answerLimit = parseAnswerLimitFromNote(sec.instruction_note);
    const effectiveCount =
      answerLimit && answerLimit < qList.length ? answerLimit : qList.length;

    let secTotal = 0;
    let formula = '';

    if (allSame) {
      const unitMark = marksArr[0];
      secTotal = unitMark * effectiveCount;
      formula =
        effectiveCount === 1
          ? toBnNum(secTotal)
          : `${toBnNum(unitMark)} × ${toBnNum(effectiveCount)} = ${toBnNum(secTotal)}`;
    } else {
      secTotal = marksArr.slice(0, effectiveCount).reduce((a, b) => a + b, 0);
      formula = toBnNum(secTotal);
    }

    grandTotal += secTotal;

    return {
      ...sec,
      title: numberedTitle,
      total_marks: secTotal,
      marks_formula: formula,
    };
  });

  return { sections: updated, totalMarks: grandTotal };
}

/**
 * Build a complete, ready-to-print Bangladeshi exam paper directly from a book's REAL Supabase questions.
 */
export function buildReadyPaperFromBook(
  book: QBBook,
  bookQuestions: QBQuestion[],
  options: {
    chapterIds?: string[];
    targetMarks: number;
    patternId?: ExamPatternId;
    shuffleSeed?: number;
    currentLayoutDesign?: LayoutDesignId;
    paperMode?: 'mixed' | 'mcq_only' | 'cq_only';
  }
): {
  sections: PaperSection[];
  configPatch: Partial<PaperConfig>;
  resolvedPattern: Exclude<ExamPatternId, 'auto'>;
  totalMarks: number;
} {
  const targetMarks = options.targetMarks || 100;
  const paperMode = options.paperMode || 'mixed';
  const resolvedPattern: Exclude<ExamPatternId, 'auto'> =
    !options.patternId || options.patternId === 'auto'
      ? detectPatternForBook(book, targetMarks)
      : options.patternId;

  const subjectType = detectSubjectType(book);

  let effectivePool = bookQuestions;
  if (paperMode === 'mcq_only') {
    const mcqOnly = bookQuestions.filter(
      (q) => q.question_format === 'mcq' || normalizeCategoryType(q.category_type) === 'mcq'
    );
    if (mcqOnly.length > 0) effectivePool = mcqOnly;
  } else if (paperMode === 'cq_only') {
    const cqOnly = bookQuestions.filter(
      (q) =>
        q.question_format === 'cq' ||
        Boolean(q.cq_stem && q.cq_sub_questions && q.cq_sub_questions.length > 0) ||
        normalizeCategoryType(q.category_type) === 'broad_question'
    );
    if (cqOnly.length > 0) effectivePool = cqOnly;
  }

  const groups = groupBookCategories(effectivePool, options.chapterIds);

  // Subject-aware priority order for school_classic, objective-first for school_board_objective, compact for school_short_creative
  const priorityOrder =
    resolvedPattern === 'school_classic'
      ? SCHOOL_CLASSIC_PRIORITY[subjectType] || SCHOOL_CLASSIC_PRIORITY.general
      : PATTERN_CATEGORY_PRIORITY[resolvedPattern] || PATTERN_CATEGORY_PRIORITY.primary_3_5;

  // Sort the book's actual categories by the pattern's authentic priority order
  const sortedGroups = [...groups].sort((a, b) => {
    const idxA = priorityOrder.indexOf(a.normalizedType);
    const idxB = priorityOrder.indexOf(b.normalizedType);
    const rankA = idxA === -1 ? 99 : idxA;
    const rankB = idxB === -1 ? 99 : idxB;
    if (rankA !== rankB) return rankA - rankB;
    return b.questions.length - a.questions.length;
  });

  let chosenGroups: CategoryGroup[];
  if (resolvedPattern === 'school_short_creative') {
    // Compact 4–5 sections max: 1-2 quick objectives + 1 core skill + short_question + broad_question
    const targetMax = targetMarks >= 100 ? 5 : 4;
    const picked: CategoryGroup[] = [];
    const usedKeys = new Set<string>();
    const addFirstMatching = (types: string[]) => {
      const match = sortedGroups.find(
        (g) => !usedKeys.has(g.key) && types.includes(g.normalizedType)
      );
      if (match) {
        picked.push(match);
        usedKeys.add(match.key);
        return true;
      }
      return false;
    };

    // 1-2 quick objective sections
    addFirstMatching(['mcq']);
    addFirstMatching(['fill_in_the_blanks', 'true_false', 'matching', 'one_word']);
    // 1 core subject skill section
    addFirstMatching(['word_meaning', 'math_solve', 'translation', 'sentence_making', 'poem', 'juktoborno']);
    // Short + broad question
    addFirstMatching(['short_question']);
    addFirstMatching(['broad_question']);

    // Fill any remaining slot up to targetMax from sortedGroups
    for (const g of sortedGroups) {
      if (picked.length >= targetMax) break;
      if (!usedKeys.has(g.key)) {
        picked.push(g);
        usedKeys.add(g.key);
      }
    }
    chosenGroups = picked.slice(0, targetMax);
  } else {
    const maxSections =
      resolvedPattern === 'school_classic' || resolvedPattern === 'school_board_objective'
        ? targetMarks <= 20
          ? 3
          : targetMarks <= 30
          ? 4
          : targetMarks <= 50
          ? 6
          : 8
        : targetMarks <= 20
        ? 3
        : targetMarks <= 30
        ? 3
        : targetMarks <= 50
        ? 5
        : 6;

    chosenGroups = sortedGroups.slice(0, Math.min(maxSections, sortedGroups.length));
  }

  // First pass: pick balanced questions and realistic per-question marks per section
  interface DraftSection {
    group: CategoryGroup;
    picked: QBQuestion[];
    unitMark: number;
    answerLimit?: number;
    instructionNote?: string;
    partLabel?: string;
    dottedLines: number;
  }

  const drafts: DraftSection[] = chosenGroups.map((group, idx) => {
    const seed = options.shuffleSeed !== undefined ? options.shuffleSeed + idx * 97 : undefined;
    const shuffled = shuffleArray(group.questions, seed);
    const unitMark = getDefaultPerQuestionMark(group.normalizedType, resolvedPattern, targetMarks);
    const count = getIdealQuestionCount(group.normalizedType, resolvedPattern, targetMarks, shuffled.length);
    const picked = shuffled.slice(0, count);

    let instructionNote: string | undefined;
    let answerLimit: number | undefined;

    if (
      resolvedPattern === 'befaq_qawmi' &&
      (group.normalizedType === 'broad_question' || group.normalizedType === 'short_question') &&
      picked.length >= 4
    ) {
      answerLimit = picked.length - 1;
      instructionNote = `যেকোনো ${toBnNum(answerLimit)}টি প্রশ্নের উত্তর দাও`;
    }

    let partLabel: string | undefined;
    if (resolvedPattern === 'secondary_dakhil') {
      if (group.normalizedType === 'mcq') {
        partLabel = 'ক-বিভাগ (বহুনির্বাচনি প্রশ্ন)';
      } else {
        partLabel = 'খ-বিভাগ (সৃজনশীল ও বর্ণনামূলক প্রশ্ন)';
      }
    }

    const dottedLines =
      (resolvedPattern === 'play_nursery' || (resolvedPattern === 'school_classic' && subjectType === 'kids')) &&
      group.normalizedType !== 'mcq' &&
      group.normalizedType !== 'matching'
        ? 1
        : 0;

    return {
      group,
      picked,
      unitMark,
      answerLimit,
      instructionNote,
      partLabel,
      dottedLines,
    };
  });

  // Balance marks so the paper total lands close to targetMarks (20, 30, 50, 100)
  const calcDraftTotal = () =>
    drafts.reduce((sum, d) => {
      const effective = d.answerLimit && d.answerLimit < d.picked.length ? d.answerLimit : d.picked.length;
      return sum + effective * d.unitMark;
    }, 0);

  let currentTotal = calcDraftTotal();

  // If total is well below targetMarks, first add more real questions from available pools, then adjust marks sensibly
  if (drafts.length > 0 && currentTotal < targetMarks) {
    let guard = 0;
    while (currentTotal < targetMarks && guard < 40) {
      guard++;
      let progressed = false;
      for (const d of drafts) {
        const remaining = targetMarks - currentTotal;
        if (remaining <= 0) break;
        const maxPerSec = d.group.normalizedType === 'mcq' ? 15 : d.group.normalizedType === 'broad_question' ? 8 : 10;
        if (d.picked.length < d.group.questions.length && d.picked.length < maxPerSec && d.unitMark <= remaining) {
          const pickedIds = new Set(d.picked.map((q) => q.id));
          const nextQ = d.group.questions.find((q) => !pickedIds.has(q.id));
          if (nextQ) {
            d.picked.push(nextQ);
            if (d.answerLimit) {
              d.answerLimit = d.picked.length - 1;
              d.instructionNote = `যেকোনো ${toBnNum(d.answerLimit)}টি প্রশ্নের উত্তর দাও`;
            }
            currentTotal = calcDraftTotal();
            progressed = true;
          }
        }
      }
      if (!progressed) break;
    }

    // If still significantly below targetMarks (e.g. a book with few broad questions for a 100-mark exam), bump broad/short marks cleanly
    if (currentTotal < targetMarks * 0.8) {
      for (let i = drafts.length - 1; i >= 0; i--) {
        const d = drafts[i];
        const effective = d.answerLimit && d.answerLimit < d.picked.length ? d.answerLimit : d.picked.length;
        if (effective <= 0) continue;
        const deficit = targetMarks - currentTotal;
        if (deficit <= 0) break;
        const allowedBump =
          d.group.normalizedType === 'broad_question'
            ? 10
            : d.group.normalizedType === 'short_question' || d.group.normalizedType === 'math_solve'
            ? 5
            : 2;
        if (d.unitMark < allowedBump) {
          const neededUnit = Math.min(allowedBump, d.unitMark + Math.ceil(deficit / effective));
          d.unitMark = neededUnit;
          currentTotal = calcDraftTotal();
        }
      }
    }
  } else if (drafts.length > 0 && currentTotal > targetMarks * 1.1) {
    // Trim excess questions cleanly from largest sections to fit targetMarks
    let guard = 0;
    while (currentTotal > targetMarks && guard < 40) {
      guard++;
      const trimmable = [...drafts]
        .filter((d) => d.picked.length > 2)
        .sort((a, b) => b.picked.length - a.picked.length)[0];
      if (!trimmable) break;
      trimmable.picked.pop();
      if (trimmable.answerLimit && trimmable.answerLimit >= trimmable.picked.length) {
        trimmable.answerLimit = Math.max(1, trimmable.picked.length - 1);
        trimmable.instructionNote = `যেকোনো ${toBnNum(trimmable.answerLimit)}টি প্রশ্নের উত্তর দাও`;
      }
      currentTotal = calcDraftTotal();
    }
  }

  // Only show part_label on the FIRST section of each part (so ক-বিভাগ / খ-বিভাগ banners don't repeat)
  let lastPartLabel: string | undefined;

  const rawSections: PaperSection[] = drafts.map((d, idx) => {
    const isRtl = d.group.isRtl;
    const isEnglish = /^[A-Za-z0-9\s.,?!:;'""()-]+$/.test(d.group.displayTitle);

    let numberingStyle: PaperSection['numbering_style'] = 'bangla_letter';
    if (isRtl) numberingStyle = 'arabic_number';
    else if (isEnglish) numberingStyle = 'english_letter';
    else if (d.group.normalizedType === 'broad_question' || d.group.normalizedType === 'matching') {
      numberingStyle = 'bangla_number';
    }

    const layout: PaperSection['layout'] =
      d.group.normalizedType === 'word_meaning' && d.picked.length >= 6
        ? '2_col'
        : '1_col';

    let partLabel = d.partLabel;
    if (partLabel && partLabel === lastPartLabel) {
      partLabel = undefined;
    } else if (partLabel) {
      lastPartLabel = partLabel;
    }

    const paperQuestions: PaperQuestion[] = d.picked.map((q, qIdx) => {
      const cqMarksSum =
        q.cq_sub_questions && q.cq_sub_questions.length > 0
          ? q.cq_sub_questions.reduce((s, sq) => s + (Number(sq.marks) || 0), 0)
          : 0;
      const itemMarks =
        paperMode === 'mcq_only'
          ? 1
          : paperMode === 'cq_only' && cqMarksSum > 0
          ? cqMarksSum
          : q.question_format === 'cq' && cqMarksSum > 0
          ? cqMarksSum
          : d.unitMark;
      return {
        id: `pq-${Date.now()}-${idx}-${qIdx}-${Math.random().toString(36).slice(2, 6)}`,
        original_id: q.id,
        question_text: q.question_text,
        category_type: q.category_type,
        options: q.options,
        answer_text: q.answer_text,
        marks: itemMarks,
        left_items: q.left_items,
        right_items: q.right_items,
        question_format: q.question_format,
        cq_stem: q.cq_stem,
        cq_sub_questions: q.cq_sub_questions,
        cognitive_level: q.cognitive_level,
        mcq_subtype: q.mcq_subtype,
        source_type: q.source_type,
        source_name: q.source_name,
        exam_year: q.exam_year,
        difficulty: q.difficulty,
        image_url: q.image_url,
        institution_id: q.institution_id,
      };
    });

    return {
      id: `sec-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      category_type: d.group.normalizedType,
      raw_category_label: d.group.displayTitle,
      title: d.group.displayTitle,
      layout,
      numbering_style: numberingStyle,
      direction: isRtl ? 'rtl' : 'ltr',
      dotted_lines: d.dottedLines,
      marks_formula: '',
      total_marks: 0,
      instruction_note: d.instructionNote,
      part_label: partLabel,
      questions: paperQuestions,
    };
  });

  const { sections, totalMarks } = recalculatePaper(rawSections);

  const isMadrasahBook = ['noorani_ctg', 'noorani_jatrabari', 'jamjam', 'salsabil_jamjam', 'befaq', 'kawmi', 'hayatul_ulya', 'hafizi', 'alia'].includes(
    normalizeBoardId(book.board)
  );

  const configPatch: Partial<PaperConfig> = {
    class_name: book.class_name,
    subject_name: book.title,
    subject_code: book.subject_code || '',
    target_marks: totalMarks || targetMarks,
    time_duration: getTimeDuration(resolvedPattern, targetMarks),
    pattern_id: resolvedPattern,
    // Keep 'standard' (সাধারণ) by default unless user switched designs or picked MCQ-only mode
    layout_design:
      paperMode === 'mcq_only'
        ? 'two_col_press'
        : options.currentLayoutDesign || 'standard',
    paper_mode: paperMode,
    bismillah_type: isMadrasahBook ? 'arabic' : 'none',
    show_student_info_box:
      resolvedPattern === 'play_nursery' ||
      (resolvedPattern === 'school_classic' && subjectType === 'kids'),
    font_size:
      resolvedPattern === 'play_nursery' ||
      (resolvedPattern === 'school_classic' && subjectType === 'kids')
        ? 15
        : 14,
    notice_text:
      resolvedPattern === 'secondary_dakhil'
        ? '[দ্রষ্টব্য: ডানপাশের সংখ্যা প্রশ্নের পূর্ণমান জ্ঞাপক।]'
        : resolvedPattern === 'befaq_qawmi'
        ? 'সকল প্রশ্নের উত্তর সুন্দর ও পরিচ্ছন্ন হস্তাক্ষরে দাও।'
        : '[দ্রষ্টব্য: ডানপাশের সংখ্যা প্রশ্নের পূর্ণমান জ্ঞাপক।]',
  };

  return {
    sections,
    configPatch,
    resolvedPattern,
    totalMarks,
  };
}

/**
 * Find prioritized unused replacement questions from the same book for 1-click Swap ("বদলান")
 * and the Question Bank Exchange Drawer ("বাছাই").
 */
export function findReplacementQuestions(
  section: PaperSection,
  currentQuestion: PaperQuestion | null,
  allBookQuestions: QBQuestion[],
  usedOriginalIds: Set<string>,
  chapterIds?: string[]
): QBQuestion[] {
  const hasChapters = Boolean(
    chapterIds && chapterIds.length > 0 && !chapterIds.includes('all')
  );
  const chapterSet = hasChapters ? new Set(chapterIds) : null;

  const targetRawKey = mergeCategoryKey(
    currentQuestion?.category_type || section.raw_category_label || section.category_type
  );
  const targetNorm = normalizeCategoryType(
    currentQuestion?.category_type || section.category_type
  );
  const currentOrigId = currentQuestion?.original_id;

  const unused = allBookQuestions.filter(
    (q) => q.id !== currentOrigId && !usedOriginalIds.has(q.id)
  );

  const tier1: QBQuestion[] = []; // Same raw category + selected chapters
  const tier2: QBQuestion[] = []; // Same normalized category + selected chapters
  const tier3: QBQuestion[] = []; // Same raw category + rest of book
  const tier4: QBQuestion[] = []; // Same normalized category + rest of book
  const tier5: QBQuestion[] = []; // Other unused in selected chapters
  const tier6: QBQuestion[] = []; // Any other unused in book

  for (const q of unused) {
    const inCh = !chapterSet || chapterSet.has(q.chapter_id);
    const sameRaw = mergeCategoryKey(q.category_type) === targetRawKey;
    const sameNorm = normalizeCategoryType(q.category_type) === targetNorm;

    if (inCh && sameRaw) tier1.push(q);
    else if (inCh && sameNorm) tier2.push(q);
    else if (sameRaw) tier3.push(q);
    else if (sameNorm) tier4.push(q);
    else if (inCh) tier5.push(q);
    else tier6.push(q);
  }

  return [...tier1, ...tier2, ...tier3, ...tier4, ...tier5, ...tier6];
}
