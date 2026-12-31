import { supabase } from '../supabase';
import { ALL_385_BOOKS } from './all385Books';
import { JATRABARI_19_BOOKS, generateChaptersForBook, generateQuestionsForBook } from './questionTemplateGenerator';
import type {
  QBBook,
  QBChapter,
  QBQuestion,
  PaperQuestion,
  PaperSection,
  PaperConfig,
  QBSavedPaper,
} from './questionBankTypes';
export * from './questionBankTypes';

const bookQuestionsCache = new Map<string, QBQuestion[]>();
const bookChaptersCache = new Map<string, QBChapter[]>();
let cachedAllBooksList: QBBook[] | null = null;
let cachedSupabaseBookIds = new Set<string>();

// ----------------------------------------------------
// BOARDS & PRESETS
// ----------------------------------------------------
export const SUPPORTED_BOARDS = [
  { id: 'all', name: 'সকল বোর্ড (সকল পাঠ্যবই)' },
  { id: 'noorani_ctg', name: 'নূরানী তালিমুল কুরআন বোর্ড বাংলাদেশ (চট্টগ্রাম)' },
  { id: 'noorani_jatrabari', name: "নূরানী তা'লিমুল কুরআন বোর্ড বাংলাদেশ (যাত্রাবাড়ী)" },
  { id: 'befaq', name: 'বেফাকুল মাদারিসিল আরাবিয়া বাংলাদেশ (বেফাক)' },
  { id: 'hayatul_ulya', name: 'আল-হাইআতুল উলইয়া লিল-জামি‘আতিল কওমিয়্যাহ' },
  { id: 'alia', name: 'বাংলাদেশ মাদ্রাসা শিক্ষা বোর্ড (ইবতেদায়ী ও দাখিল)' },
  { id: 'nctb', name: 'এনসিটিবি সাধারণ স্কুল ও কিন্ডারগার্টেন (NCTB)' },
  { id: 'kawmi', name: 'কওমি মাদ্রাসা শিক্ষা বোর্ড (দারুল উলুম নিসাব)' },
  { id: 'hafizi', name: 'হাফিজি ও তাহফিজুল কুরআন শিক্ষা বোর্ড' },
  { id: 'english_medium', name: 'ইংলিশ মিডিয়াম ও ক্যাডেট মাদ্রাসা কারিকুলাম' },
  { id: 'jamjam', name: 'জমজম নূরানী তালিমুল কুরআন বোর্ড বাংলাদেশ' },
  { id: 'salsabil_jamjam', name: 'সালসাবিল, ইতমিনান ও অন্যান্য নূরানী বোর্ড' },
];

export const SUPPORTED_CLASSES = [
  'প্লে (Play)',
  'নার্সারী (Nursery)',
  'প্রথম শ্রেণি (Class 1)',
  'দ্বিতীয় শ্রেণি (Class 2)',
  'তৃতীয় শ্রেণি (Class 3)',
  'চতুর্থ শ্রেণি (Class 4)',
  'পঞ্চম শ্রেণি (Class 5)',
  'ষষ্ঠ শ্রেণি (Class 6)',
  'সপ্তম শ্রেণি (Class 7)',
  'অষ্টম শ্রেণি (Class 8)',
  'নবম-দশম শ্রেণি (Class 9-10)',
  'তাহফিজুল কুরআন (Tahfiz)',
  'ইবতেদাইয়্যাহ ১ম শ্রেণি',
  'ইবতেদাইয়্যাহ ২য় শ্রেণি',
  'ইবতেদাইয়্যাহ ৩য় শ্রেণি',
  'ইবতেদাইয়্যাহ ৪র্থ শ্রেণি',
  'ইবতেদাইয়্যাহ ৫ম শ্রেণি (সমাপনী)',
  'মারহালাতুল মুতাওয়াসসিতাহ (Mutawassitah)',
  'মারহালাতুল সানাবিয়্যাহ আম্মাহ (Sanawiyyah)',
  'মারহালাতুল ফযীলত ও তাকমীল',
  'দাওরায়ে হাদিস (তাকমীল)',
  'ইবতেদায়ী ১ম শ্রেণি',
  'ইবতেদায়ী ২য় শ্রেণি',
  'ইবতেদায়ী ৩য় শ্রেণি',
  'ইবতেদায়ী ৪র্থ শ্রেণি',
  'ইবতেদায়ী ৫ম শ্রেণি (সমাপনী)',
  'দাখিল ৬ষ্ঠ শ্রেণি',
  'দাখিল ৭ম শ্রেণি',
  'দাখিল ৮ম শ্রেণি',
  'দাখিল ৯ম শ্রেণি',
  'দাখিল ১০ম শ্রেণি'
];

export const getSupportedBoards = (lang: string = 'bn') => {
  if (lang === 'en') {
    return [
      { id: 'all', name: 'All Boards (Complete Library)' },
      { id: 'noorani_ctg', name: 'Noorani Talimul Quran Board (Chattogram)' },
      { id: 'noorani_jatrabari', name: 'Noorani Talimul Quran Board (Jatrabari)' },
      { id: 'befaq', name: 'Befaqul Madarisil Arabia Bangladesh (Befaq)' },
      { id: 'hayatul_ulya', name: 'Al-Haiatul Ulya Lil-Jamiatil Qawmia' },
      { id: 'alia', name: 'Madrasah Education Board (Ibtedayi & Dakhil)' },
      { id: 'nctb', name: 'NCTB General School & Kindergarten' },
      { id: 'kawmi', name: 'Kawmi Madrasah Curriculum (Darse Nizami)' },
      { id: 'hafizi', name: 'Hafizi & Tahfizul Quran Board' },
      { id: 'english_medium', name: 'English Medium & Cadet Madrasah' },
      { id: 'jamjam', name: 'Jamjam Noorani Talimul Quran Board' },
      { id: 'salsabil_jamjam', name: 'Salsabil, Itminan & Other Noorani Boards' },
    ];
  }
  return [
    { id: 'all', name: 'সকল বোর্ড (সকল পাঠ্যবই)' },
    { id: 'noorani_ctg', name: 'নূরানী তালিমুল কুরআন বোর্ড বাংলাদেশ (চট্টগ্রাম)' },
    { id: 'noorani_jatrabari', name: "নূরানী তা'লিমুল কুরআন বোর্ড বাংলাদেশ (যাত্রাবাড়ী)" },
    { id: 'befaq', name: 'বেফাকুল মাদারিসিল আরাবিয়া বাংলাদেশ (বেফাক)' },
    { id: 'hayatul_ulya', name: 'আল-হাইআতুল উলইয়া লিল-জামি‘আতিল কওমিয়্যাহ' },
    { id: 'alia', name: 'বাংলাদেশ মাদ্রাসা শিক্ষা বোর্ড (ইবতেদায়ী ও দাখিল)' },
    { id: 'nctb', name: 'এনসিটিবি সাধারণ স্কুল ও কিন্ডারগার্টেন (NCTB)' },
    { id: 'kawmi', name: 'কওমি মাদ্রাসা শিক্ষা বোর্ড (দারুল উলুম নিসাব)' },
    { id: 'hafizi', name: 'হাফিজি ও তাহফিজুল কুরআন শিক্ষা বোর্ড' },
    { id: 'english_medium', name: 'ইংলিশ মিডিয়াম ও ক্যাডেট মাদ্রাসা কারিকুলাম' },
    { id: 'jamjam', name: 'জমজম নূরানী তালিমুল কুরআন বোর্ড বাংলাদেশ' },
    { id: 'salsabil_jamjam', name: 'সালসাবিল, ইতমিনান ও অন্যান্য নূরানী বোর্ড' },
  ];
};

export const getClassesForBoard = (boardId: string, lang: string = 'bn'): string[] => {
  const norm = normalizeBoardId(boardId);
  const isEn = lang === 'en';

  if (norm === 'noorani_ctg' || norm === 'noorani_jatrabari' || norm === 'jamjam' || norm === 'salsabil_jamjam') {
    return isEn ? [
      'Play',
      'Nursery',
      'Class 1',
      'Class 2',
      'Class 3',
      'Class 4',
      'Class 5'
    ] : [
      'প্লে',
      'নার্সারি',
      'প্রথম শ্রেণি',
      'দ্বিতীয় শ্রেণি',
      'তৃতীয় শ্রেণি',
      'চতুর্থ শ্রেণি',
      'পঞ্চম শ্রেণি'
    ];
  }
  if (norm === 'befaq') {
    return isEn ? [
      'Tahfizul Quran',
      'Taisir',
      'Ibtedaiyyah 1st Year',
      'Ibtedaiyyah 2nd Year',
      'Ibtedaiyyah 3rd Year',
      'Ibtedaiyyah 4th Year',
      'Ibtedaiyyah 5th Year (Final)',
      'Marhalatul Mutawassitah',
      'Marhalatul Sanawiyyah Ammah',
      'Marhalatul Fazilat & Takmil'
    ] : [
      'তাহফিজুল কুরআন',
      'তাইসীর (Taisir)',
      'ইবতেদাইয়্যাহ ১ম শ্রেণি',
      'ইবতেদাইয়্যাহ ২য় শ্রেণি',
      'ইবতেদাইয়্যাহ ৩য় শ্রেণি',
      'ইবতেদাইয়্যাহ ৪র্থ শ্রেণি',
      'ইবতেদাইয়্যাহ ৫ম শ্রেণি (সমাপনী)',
      'মারহালাতুল মুতাওয়াসসিতাহ',
      'মারহালাতুল সানাবিয়্যাহ আম্মাহ',
      'মারহালাতুল ফযীলত ও তাকমীল'
    ];
  }
  if (norm === 'hayatul_ulya') {
    return isEn ? [
      'Dawra-e-Hadith (Takmil)',
      'Ulumul Hadith & Tafsir',
      'Ifta & Fiqh Department'
    ] : [
      'দাওরায়ে হাদিস (তাকমীল)',
      'উলুমুল হাদিস ও তাফসীর',
      'ইফতা ও ফিকহ বিভাগ'
    ];
  }
  if (norm === 'kawmi') {
    return isEn ? [
      'Tahfizul Quran',
      'Ibtedaiyyah (Class 1-5)',
      'Mizan & Nahbemir (Mutawassitah)',
      'Hedayatun Nahw & Kafia (Sanawiyyah)',
      'Sharhe Jami & Jalalain (Fazilat)',
      'Dawra-e-Hadith (Takmil)'
    ] : [
      'তাহফিজুল কুরআন',
      'ইবতেদাইয়্যাহ (১ম-৫ম)',
      'মিযান ও নাহবেমীর (মুতাওয়াসসিতাহ)',
      'হেদায়াতুন নাহু ও কাফিয়া (সানাবিয়্যাহ)',
      'শরহে জামি ও জালালাইন (ফযীলত)',
      'দাওরায়ে হাদিস (তাকমীল)'
    ];
  }
  if (norm === 'hafizi') {
    return isEn ? [
      'Noorani Qaida & Makhraj',
      'Ampara & Nazera Group',
      'Hifzul Quran (Para 1-10)',
      'Hifzul Quran (Para 11-20)',
      'Hifzul Quran (Complete 30 Para)',
      'Tajweed & Masnoon Dua'
    ] : [
      'নূরানী কায়দা ও মাখরাজ',
      'আমপারা ও নাজেরা বিভাগ',
      'হিফজুল কুরআন (১ম-১০ম পারা)',
      'হিফজুল কুরআন (১১তম-২০তম পারা)',
      'হিফজুল কুরআন (পূর্ণ ৩০ পারা)',
      'তাজবীদ ও মাসনূন দোয়া'
    ];
  }
  if (norm === 'english_medium') {
    return isEn ? [
      'Playgroup',
      'Nursery / KG',
      'Grade 1 (Standard 1)',
      'Grade 2 (Standard 2)',
      'Grade 3 (Standard 3)',
      'Grade 4 (Standard 4)',
      'Grade 5 (Standard 5)',
      'Grade 6 - 8 (Junior Secondary)',
      'O-Level / IGCSE Islamic & General'
    ] : [
      'Playgroup (প্লে-গ্রুপ)',
      'Nursery / KG (নার্সারি)',
      'Grade 1 (প্রথম শ্রেণি)',
      'Grade 2 (দ্বিতীয় শ্রেণি)',
      'Grade 3 (তৃতীয় শ্রেণি)',
      'Grade 4 (চতুর্থ শ্রেণি)',
      'Grade 5 (পঞ্চম শ্রেণি)',
      'Grade 6-8 (জুনিয়র সেকেন্ডারি)',
      'O-Level / IGCSE (ও-লেভেল)'
    ];
  }
  if (norm === 'alia') {
    return isEn ? [
      'Ibtedayi Class 1',
      'Ibtedayi Class 2',
      'Ibtedayi Class 3',
      'Ibtedayi Class 4',
      'Ibtedayi Class 5 (Final)',
      'Dakhil Class 6',
      'Dakhil Class 7',
      'Dakhil Class 8',
      'Dakhil Class 9',
      'Dakhil Class 10'
    ] : [
      'ইবতেদায়ী ১ম শ্রেণি',
      'ইবতেদায়ী ২য় শ্রেণি',
      'ইবতেদায়ী ৩য় শ্রেণি',
      'ইবতেদায়ী ৪র্থ শ্রেণি',
      'ইবতেদায়ী ৫ম শ্রেণি (সমাপনী)',
      'দাখিল ৬ষ্ঠ শ্রেণি',
      'দাখিল ৭ম শ্রেণি',
      'দাখিল ৮ম শ্রেণি',
      'দাখিল ৯ম শ্রেণি',
      'দাখিল ১০ম শ্রেণি'
    ];
  }
  if (norm === 'nctb') {
    return isEn ? [
      'Pre-Primary / Play',
      'Nursery',
      'Class 1',
      'Class 2',
      'Class 3',
      'Class 4',
      'Class 5',
      'Class 6',
      'Class 7',
      'Class 8',
      'Class 9-10'
    ] : [
      'প্রাক-প্রাথমিক / প্লে',
      'নার্সারি',
      'প্রথম শ্রেণি',
      'দ্বিতীয় শ্রেণি',
      'তৃতীয় শ্রেণি',
      'চতুর্থ শ্রেণি',
      'পঞ্চম শ্রেণি',
      'ষষ্ঠ শ্রেণি',
      'সপ্তম শ্রেণি',
      'অষ্টম শ্রেণি',
      'নবম-দশম শ্রেণি'
    ];
  }
  return isEn ? [
    'Play', 'Nursery', 'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5',
    'Class 6', 'Class 7', 'Class 8', 'Class 9-10', 'Tahfizul Quran', 'Dakhil', 'Dawra-e-Hadith'
  ] : SUPPORTED_CLASSES;
};

export const getQuestionCategories = (lang: string = 'bn') => {
  if (lang === 'en') {
    return [
      { id: 'all', label: 'All Question Types' },
      { id: 'mcq', label: 'Multiple Choice (MCQ)' },
      { id: 'fill_in_the_blanks', label: 'Fill in the Blanks' },
      { id: 'one_word', label: 'One Word Answers' },
      { id: 'short_question', label: 'Short Questions' },
      { id: 'broad_question', label: 'Descriptive / Broad Questions' },
      { id: 'word_meaning', label: 'Word Meanings & Opposites' },
      { id: 'true_false', label: 'True / False' },
      { id: 'matching', label: 'Matching Table (Left & Right)' },
      { id: 'arabic_writing', label: 'Arabic Letters & Verses' },
    ];
  }
  return [
    { id: 'all', label: 'সকল ধরনের প্রশ্ন' },
    { id: 'mcq', label: 'সঠিক উত্তরটি বেছে নাও (এমসিকিউ)' },
    { id: 'fill_in_the_blanks', label: 'উপযুক্ত শব্দ দিয়ে শূন্যস্থান পূরণ করো' },
    { id: 'one_word', label: 'এক কথায় উত্তর দাও' },
    { id: 'short_question', label: 'সংক্ষিপ্ত প্রশ্নোত্তর' },
    { id: 'broad_question', label: 'রচনামূলক ও বর্ণনামূলক প্রশ্ন' },
    { id: 'word_meaning', label: 'শব্দার্থ ও বিপরীত শব্দ' },
    { id: 'true_false', label: 'সত্য বা মিথ্যা নির্ণয় করো' },
    { id: 'matching', label: 'ডান-বাম মিলকরণ টেবিল' },
    { id: 'arabic_writing', label: 'আরবি হরফ, বাক্য ও হরকত লিখন' },
  ];
};

export const QUESTION_CATEGORIES = [
  { id: 'all', label: 'সকল ধরন (All Categories)' },
  { id: 'mcq', label: 'সঠিক উত্তরটি বেছে নাও (MCQ)' },
  { id: 'fill_in_the_blanks', label: 'শূন্যস্থান পূরণ করো' },
  { id: 'one_word', label: 'এক কথায় উত্তর দাও' },
  { id: 'short_question', label: 'সংক্ষিপ্ত প্রশ্ন' },
  { id: 'broad_question', label: 'রচনামূলক / বর্ণনামূলক প্রশ্ন' },
  { id: 'word_meaning', label: 'শব্দার্থ ও বিপরীত শব্দ' },
  { id: 'true_false', label: 'সত্য / মিথ্যা নির্ণয় করো' },
  { id: 'matching', label: 'ডান-বাম মিলকরণ' },
  { id: 'arabic_writing', label: 'আরবি হরফ, বাক্য ও আয়াত লিখন' },
];

// ----------------------------------------------------
// COMPREHENSIVE SEED DATA (Fallbacks covering all boards)
// ----------------------------------------------------
export const SEED_BOOKS: QBBook[] = [
  // --- 1. NOORANI CHITTAGONG BOARD ---
  {
    id: 'b-noorani-play-harf',
    board: 'noorani_ctg',
    class_name: 'প্লে (Play)',
    title: 'ছোটদের নূরানী হরফ ও ছড়া',
    subject_code: '০০১',
    source_type: 'qawmi',
    total_chapters: 3,
    total_questions: 35,
  },
  {
    id: 'b-noorani-nur-ampara',
    board: 'noorani_ctg',
    class_name: 'নার্সারী (Nursery)',
    title: 'নূরানী আমপারা ও তাজবীদ কায়দা',
    subject_code: '০০২',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 42,
  },
  {
    id: 'b-noorani-quran-1',
    board: 'noorani_ctg',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'নূরানী কুরআন শিক্ষা ও তাজবীদ',
    subject_code: '১০১',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 64,
  },
  {
    id: 'b-noorani-bangla-1',
    board: 'noorani_ctg',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'নূরানী বাংলা পাঠ ও ব্যাকরণ',
    subject_code: '১০২',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 52,
  },
  {
    id: 'b-noorani-math-1',
    board: 'noorani_ctg',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'নূরানী সহজ গণিত',
    subject_code: '১০৩',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-noorani-eng-1',
    board: 'noorani_ctg',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'Noorani English Reader 1',
    subject_code: '১০৪',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 45,
  },
  {
    id: 'b-noorani-quran-2',
    board: 'noorani_ctg',
    class_name: 'দ্বিতীয় শ্রেণি (Class 2)',
    title: 'নূরানী কুরআন মাজীদ ও তাজবীদ ২য়',
    subject_code: '২০১',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 55,
  },
  {
    id: 'b-noorani-bangla-2',
    board: 'noorani_ctg',
    class_name: 'দ্বিতীয় শ্রেণি (Class 2)',
    title: 'নূরানী বাংলা পাঠ ২য় শ্রেণি',
    subject_code: '২০২',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-noorani-math-2',
    board: 'noorani_ctg',
    class_name: 'দ্বিতীয় শ্রেণি (Class 2)',
    title: 'নূরানী প্রাথমিক গণিত ২য়',
    subject_code: '২০৩',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 46,
  },
  {
    id: 'b-noorani-quran-3',
    board: 'noorani_ctg',
    class_name: 'তৃতীয় শ্রেণি (Class 3)',
    title: 'নূরানী কুরআনুল কারীম নাজেরা ও তাজবীদ',
    subject_code: '৩০১',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 60,
  },
  {
    id: 'b-noorani-bangla-3',
    board: 'noorani_ctg',
    class_name: 'তৃতীয় শ্রেণি (Class 3)',
    title: 'নূরানী বাংলা পাঠ ৩য় শ্রেণি',
    subject_code: '৩০২',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 50,
  },

  // --- 2. NOORANI JATRABARI BOARD (19 Complete Books across Play to Class 3) ---
  ...JATRABARI_19_BOOKS,

  // --- 3. BEFAQUL MADARISIL ARABIA (বেফাক) ---
  {
    id: 'b-befaq-tahfiz-quran',
    board: 'befaq',
    class_name: 'তাহফিজুল কুরআন (Tahfiz)',
    title: 'তাহফিজুল কুরআন তাজবীদ ও হাদিস',
    subject_code: 'B-001',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 65,
  },
  {
    id: 'b-befaq-akaid-1',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ১ম শ্রেণি',
    title: 'আকাইদ ও ফিকহুল ইসলাম ১ম শ্রেণি',
    subject_code: 'B-101',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 60,
  },
  {
    id: 'b-befaq-akaid-ibte',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ২য় শ্রেণি',
    title: 'আকাইদ ও ফিকহুল ইসলাম ২য় শ্রেণি',
    subject_code: 'B-201',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 72,
  },
  {
    id: 'b-befaq-arabic-2',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ২য় শ্রেণি',
    title: 'আত-তারীকু ইল্যাল আরাবিয়্যাহ (এসো আরবি শিখি)',
    subject_code: 'B-202',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 58,
  },
  {
    id: 'b-befaq-quran-3',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ৩য় শ্রেণি',
    title: 'কুরআন মাজিদ ও তাজবীদ ৩য় শ্রেণি',
    subject_code: 'B-301',
    source_type: 'qawmi',
    total_chapters: 5,
    total_questions: 62,
  },
  {
    id: 'b-befaq-sirat-4',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ৪র্থ শ্রেণি',
    title: 'সিরাতুন নবী (সা.) ও ইসলামী ইতিহাস',
    subject_code: 'B-401',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 70,
  },
  {
    id: 'b-befaq-sanad-5',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ৫ম শ্রেণি (সমাপনী)',
    title: 'আল-আকাইদ ওয়াল ফিকহ (৫ম সনদ পরীক্ষা)',
    subject_code: 'B-501',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 80,
  },
  {
    id: 'b-befaq-luga-5',
    board: 'befaq',
    class_name: 'ইবতেদাইয়্যাহ ৫ম শ্রেণি (সমাপনী)',
    title: 'আল-লুগাতুল আরাবিয়্যাহ ও কাওয়ায়েদ (৫ম সনদ)',
    subject_code: 'B-502',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 75,
  },
  {
    id: 'b-befaq-mut-sarf',
    board: 'befaq',
    class_name: 'মারহালাতুল মুতাওয়াসসিতাহ (Mutawassitah)',
    title: 'ইলমুস সরফ ও ইলমুন নাহব (মুতাওয়াসসিতাহ)',
    subject_code: 'B-601',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 78,
  },
  {
    id: 'b-befaq-mut-quduri',
    board: 'befaq',
    class_name: 'মারহালাতুল মুতাওয়াসসিতাহ (Mutawassitah)',
    title: 'মুখতাসারুল কুদূরী (তাহারাত ও সালাত)',
    subject_code: 'B-602',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 72,
  },
  {
    id: 'b-befaq-san-kafia',
    board: 'befaq',
    class_name: 'মারহালাতুল সানাবিয়্যাহ আম্মাহ (Sanawiyyah)',
    title: 'আল-কাফিয়া ও শরহে বেকায়াহ',
    subject_code: 'B-701',
    source_type: 'qawmi',
    total_chapters: 7,
    total_questions: 82,
  },

  // --- 4. ALIA MADRASAH BOARD ---
  {
    id: 'b-alia-quran-1',
    board: 'alia',
    class_name: 'ইবতেদায়ী ১ম শ্রেণি',
    title: 'কুরআন মাজিদ ও তাজভিদ ১ম শ্রেণি',
    subject_code: 'A-101',
    source_type: 'nctb',
    total_chapters: 5,
    total_questions: 52,
  },
  {
    id: 'b-alia-akaid-1',
    board: 'alia',
    class_name: 'ইবতেদায়ী ১ম শ্রেণি',
    title: 'আকায়েদ ও ফিকহ ১ম শ্রেণি',
    subject_code: 'A-102',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-alia-islam-3',
    board: 'alia',
    class_name: 'ইবতেদায়ী ৩য় শ্রেণি',
    title: 'কুরআন মাজিদ ও তাজভিদ (ইবতেদায়ী ৩য়)',
    subject_code: '৩০১',
    source_type: 'nctb',
    total_chapters: 6,
    total_questions: 68,
  },
  {
    id: 'b-alia-somaponi-5',
    board: 'alia',
    class_name: 'ইবতেদায়ী ৫ম শ্রেণি (সমাপনী)',
    title: 'কুরআন মাজিদ ও তাজভীদ (ইবতেদায়ী সমাপনী)',
    subject_code: 'A-501',
    source_type: 'nctb',
    total_chapters: 6,
    total_questions: 84,
  },
  {
    id: 'b-alia-akaid-5',
    board: 'alia',
    class_name: 'ইবতেদায়ী ৫ম শ্রেণি (সমাপনী)',
    title: 'আল-আকাইদ ওয়াল ফিকহ (সমাপনী)',
    subject_code: 'A-502',
    source_type: 'nctb',
    total_chapters: 6,
    total_questions: 78,
  },
  {
    id: 'b-alia-dakhil-quran',
    board: 'alia',
    class_name: 'দাখিল ৯ম শ্রেণি',
    title: 'দাখিল কুরআন মাজিদ ও তাজভিদ',
    subject_code: 'D-101',
    source_type: 'nctb',
    total_chapters: 7,
    total_questions: 90,
  },
  {
    id: 'b-alia-dakhil-hadith',
    board: 'alia',
    class_name: 'দাখিল ১০ম শ্রেণি',
    title: 'দাখিল হাদিস শরিফ ও উসূলুল হাদিস',
    subject_code: 'D-102',
    source_type: 'nctb',
    total_chapters: 7,
    total_questions: 88,
  },

  // --- 5. NCTB SCHOOL & KINDERGARTEN BOARD ---
  {
    id: 'b-nctb-play-bangla',
    board: 'nctb',
    class_name: 'প্লে (Play)',
    title: 'ছোটদের বর্ণমালা ও মজার ছড়া',
    subject_code: 'N-001',
    source_type: 'nctb',
    total_chapters: 3,
    total_questions: 30,
  },
  {
    id: 'b-nctb-nur-abc',
    board: 'nctb',
    class_name: 'নার্সারী (Nursery)',
    title: 'Nursery English & Numbers',
    subject_code: 'N-002',
    source_type: 'nctb',
    total_chapters: 3,
    total_questions: 35,
  },
  {
    id: 'b-nctb-bangla-1',
    board: 'nctb',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'আমার বাংলা বই ১ম শ্রেণি',
    subject_code: 'N-101',
    source_type: 'nctb',
    total_chapters: 5,
    total_questions: 56,
  },
  {
    id: 'b-nctb-math-1',
    board: 'nctb',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'প্রাথমিক গণিত ১ম শ্রেণি',
    subject_code: 'N-102',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-nctb-bangla-2',
    board: 'nctb',
    class_name: 'দ্বিতীয় শ্রেণি (Class 2)',
    title: 'আমার বাংলা বই ২য় শ্রেণি',
    subject_code: 'N-201',
    source_type: 'nctb',
    total_chapters: 5,
    total_questions: 58,
  },
  {
    id: 'b-nctb-bangla-3',
    board: 'nctb',
    class_name: 'তৃতীয় শ্রেণি (Class 3)',
    title: 'আমার বাংলা বই ৩য় শ্রেণি',
    subject_code: 'N-301',
    source_type: 'nctb',
    total_chapters: 6,
    total_questions: 64,
  },
  {
    id: 'b-nctb-bangla-4',
    board: 'nctb',
    class_name: 'চতুর্থ শ্রেণি (Class 4)',
    title: 'আমার বাংলা বই (NCTB ৪র্থ)',
    subject_code: '৪০১',
    source_type: 'nctb',
    total_chapters: 7,
    total_questions: 84,
  },
  {
    id: 'b-nctb-bangla-5',
    board: 'nctb',
    class_name: 'পঞ্চম শ্রেণি (Class 5)',
    title: 'আমার বাংলা বই ৫ম শ্রেণি',
    subject_code: 'N-501',
    source_type: 'nctb',
    total_chapters: 7,
    total_questions: 86,
  },
  {
    id: 'b-nctb-math-5',
    board: 'nctb',
    class_name: 'পঞ্চম শ্রেণি (Class 5)',
    title: 'প্রাথমিক গণিত ৫ম শ্রেণি (NCTB)',
    subject_code: 'N-502',
    source_type: 'nctb',
    total_chapters: 6,
    total_questions: 72,
  },
  {
    id: 'b-nctb-math-high',
    board: 'nctb',
    class_name: 'অষ্টম শ্রেণি (Class 8)',
    title: 'সাধারণ গণিত ৮ম শ্রেণি',
    subject_code: 'N-801',
    source_type: 'nctb',
    total_chapters: 7,
    total_questions: 80,
  },
  {
    id: 'b-nctb-ssc-bangla',
    board: 'nctb',
    class_name: 'নবম-দশম শ্রেণি (Class 9-10)',
    title: 'বাংলা সাহিত্য ও সহপাঠ (SSC)',
    subject_code: 'N-901',
    source_type: 'nctb',
    total_chapters: 8,
    total_questions: 95,
  },

  // --- 6. SALSABIL & JAMJAM BOARD ---
  {
    id: 'b-salsabil-deeni-play',
    board: 'salsabil_jamjam',
    class_name: 'প্লে (Play)',
    title: 'ছোটদের দ্বীন শিক্ষা ও হরফ পরিচিতি',
    subject_code: 'S-001',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 36,
  },
  {
    id: 'b-salsabil-nursery-qaida',
    board: 'salsabil_jamjam',
    class_name: 'নার্সারি (Nursery)',
    title: 'সালসাবিল নূরানী কায়দা ও মাসনূন দোয়া',
    subject_code: 'S-002',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 40,
  },
  {
    id: 'b-salsabil-class1-quran',
    board: 'salsabil_jamjam',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    title: 'সালসাবিল কুরআন শিক্ষা ও তাজবীদ ১ম শ্রেণি',
    subject_code: 'S-101',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 44,
  },
  {
    id: 'b-jamjam-play-qaida',
    board: 'jamjam',
    class_name: 'প্লে (Play)',
    title: 'জমজম নূরানী হরফ ও কায়দা শিক্ষা (প্লে)',
    subject_code: 'JM-001',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 36,
  },
  {
    id: 'b-jamjam-nursery-ampara',
    board: 'jamjam',
    class_name: 'নার্সারি (Nursery)',
    title: 'জমজম নূরানী আমপারা ও আদব শিক্ষা (নার্সারি)',
    subject_code: 'JM-002',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 40,
  },
  {
    id: 'b-befaq-fazilat-mishkat',
    board: 'befaq',
    class_name: 'মারহালাতুল ফযীলত ও তাকমীল',
    title: 'মিশকাতুল মাসাবীহ ও তাফসীরে জালালাইন',
    subject_code: 'B-801',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 80,
  },
  {
    id: 'b-befaq-fazilat-hidaya',
    board: 'befaq',
    class_name: 'মারহালাতুল ফযীলত ও তাকমীল',
    title: 'আল-হিদায়া (ফিকহ) ও সহীহ বুখারী শরীফ',
    subject_code: 'B-802',
    source_type: 'qawmi',
    total_chapters: 6,
    total_questions: 80,
  },

  // --- 7. AL-HAIATUL ULYA (আল-হাইআতুল উলইয়া) ---
  {
    id: 'b-hayat-bukhari-1',
    board: 'hayatul_ulya',
    class_name: 'দাওরায়ে হাদিস (তাকমীল)',
    title: 'সহীহ আল-বুখারী শরীফ (১ম ও ২য় খণ্ড)',
    subject_code: 'H-101',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-hayat-muslim-1',
    board: 'hayatul_ulya',
    class_name: 'দাওরায়ে হাদিস (তাকমীল)',
    title: 'সহীহ মুসলিম শরীফ ও জামে তিরমিযী শরীফ',
    subject_code: 'H-102',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-hayat-abudawud-1',
    board: 'hayatul_ulya',
    class_name: 'দাওরায়ে হাদিস (তাকমীল)',
    title: 'সুনানে আবু দাউদ, নাসায়ী ও ইবনে মাজাহ শরীফ',
    subject_code: 'H-103',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 56,
  },
  {
    id: 'b-hayat-tahabi-1',
    board: 'hayatul_ulya',
    class_name: 'উলুমুল হাদিস ও তাফসীর',
    title: 'শরহে মাআনিল আছার (তাহাবী শরীফ) ও মুওয়াত্তা ইমাম মালিক',
    subject_code: 'H-201',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 54,
  },
  {
    id: 'b-hayat-ifta-1',
    board: 'hayatul_ulya',
    class_name: 'ইফতা ও ফিকহ বিভাগ',
    title: 'উসূলুল ইফতা, রদ্দুল মুহতার (শামী) ও ফিকহী মাসায়েল',
    subject_code: 'H-301',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 52,
  },

  // --- 8. KAWMI MADRASAH BOARD (কওমি মাদ্রাসা নিসাব) ---
  {
    id: 'b-kawmi-tahfiz-1',
    board: 'kawmi',
    class_name: 'তাহফিজুল কুরআন',
    title: 'তাহফিজুল কুরআন তাজবীদ ও মাসনূন দোয়া',
    subject_code: 'K-001',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-kawmi-ibte-1',
    board: 'kawmi',
    class_name: 'ইবতেদাইয়্যাহ (১ম-৫ম)',
    title: 'তা‘লীমুল ইসলাম, বেহেশতী জেওর ও এসো আরবি শিখি',
    subject_code: 'K-101',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 56,
  },
  {
    id: 'b-kawmi-mizan-1',
    board: 'kawmi',
    class_name: 'মিযান ও নাহবেমীর (মুতাওয়াসসিতাহ)',
    title: 'মিযানুস সরফ, নাহবেমীর ও রওযাতুল আদব',
    subject_code: 'K-201',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-kawmi-kafia-1',
    board: 'kawmi',
    class_name: 'হেদায়াতুন নাহু ও কাফিয়া (সানাবিয়্যাহ)',
    title: 'হেদায়াতুন নাহু, আল-কাফিয়া ও মুখতাসারুল কুদূরী',
    subject_code: 'K-301',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-kawmi-jalalain-1',
    board: 'kawmi',
    class_name: 'শরহে জামি ও জালালাইন (ফযীলত)',
    title: 'শরহে জামী, তাফসীরে জালালাইন ও আল-হিদায়া',
    subject_code: 'K-401',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 64,
  },
  {
    id: 'b-kawmi-dawra-1',
    board: 'kawmi',
    class_name: 'দাওরায়ে হাদিস (তাকমীল)',
    title: 'সিহাহ সিত্তাহ: বুখারী, মুসলিম ও তিরমিযী শরীফ',
    subject_code: 'K-501',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 64,
  },

  // --- 9. HAFIZI & TAHFIZUL QURAN BOARD (হাফিজি বোর্ড) ---
  {
    id: 'b-hafizi-qaida-1',
    board: 'hafizi',
    class_name: 'নূরানী কায়দা ও মাখরাজ',
    title: 'নূরানী কায়দা, মাখরাজ ও সিফাত শিক্ষা',
    subject_code: 'HF-101',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-hafizi-nazera-1',
    board: 'hafizi',
    class_name: 'আমপারা ও নাজেরা বিভাগ',
    title: 'আমপারা (৩০তম পারা) ও বিশুদ্ধ নাজেরা তিলাওয়াত',
    subject_code: 'HF-102',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 52,
  },
  {
    id: 'b-hafizi-para-10',
    board: 'hafizi',
    class_name: 'হিফজুল কুরআন (১ম-১০ম পারা)',
    title: 'হিফজুল কুরআন মুসাবাকাহ ও ইয়াদ (১ম-১০ম পারা)',
    subject_code: 'HF-201',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 50,
  },
  {
    id: 'b-hafizi-para-20',
    board: 'hafizi',
    class_name: 'হিফজুল কুরআন (১১তম-২০তম পারা)',
    title: 'হিফজুল কুরআন মুসাবাকাহ ও ইয়াদ (১১তম-২০তম পারা)',
    subject_code: 'HF-202',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 50,
  },
  {
    id: 'b-hafizi-para-30',
    board: 'hafizi',
    class_name: 'হিফজুল কুরআন (পূর্ণ ৩০ পারা)',
    title: 'খতমে কুরআন, মুতাশাবিহাত ও হিফজ সমাপনী সনদ পরীক্ষা',
    subject_code: 'HF-301',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-hafizi-tajweed-1',
    board: 'hafizi',
    class_name: 'তাজবীদ ও মাসনূন দোয়া',
    title: 'জামালুল কুরআন (তাজবীদ), মাসনূন দোয়া ও নামাজ শিক্ষা',
    subject_code: 'HF-401',
    source_type: 'qawmi',
    total_chapters: 4,
    total_questions: 54,
  },

  // --- 10. ENGLISH MEDIUM & CADET MADRASAH BOARD ---
  {
    id: 'b-engmed-play-1',
    board: 'english_medium',
    class_name: 'Playgroup (প্লে-গ্রুপ)',
    title: ' Cambridge Phonics, Alphabet & Arabic Huruf (Playgroup)',
    subject_code: 'EM-001',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 40,
  },
  {
    id: 'b-engmed-nursery-1',
    board: 'english_medium',
    class_name: 'Nursery / KG (নার্সারি)',
    title: 'Radiant Way, Early Math & Islamic Manners (KG)',
    subject_code: 'EM-002',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 44,
  },
  {
    id: 'b-engmed-grade1-eng',
    board: 'english_medium',
    class_name: 'Grade 1 (প্রথম শ্রেণি)',
    title: 'Oxford Progressive English & Grammar (Grade 1)',
    subject_code: 'EM-101',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-engmed-grade1-islam',
    board: 'english_medium',
    class_name: 'Grade 1 (প্রথম শ্রেণি)',
    title: 'Islamic Studies & Quranic Arabic (Grade 1)',
    subject_code: 'EM-102',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 48,
  },
  {
    id: 'b-engmed-grade2-eng',
    board: 'english_medium',
    class_name: 'Grade 2 (দ্বিতীয় শ্রেণি)',
    title: 'Cambridge Primary English & Mathematics (Grade 2)',
    subject_code: 'EM-201',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 50,
  },
  {
    id: 'b-engmed-grade3-eng',
    board: 'english_medium',
    class_name: 'Grade 3 (তৃতীয় শ্রেণি)',
    title: 'Junior English Grammar, Science & Islamic Studies (Grade 3)',
    subject_code: 'EM-301',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 52,
  },
  {
    id: 'b-engmed-grade4-eng',
    board: 'english_medium',
    class_name: 'Grade 4 (চতুর্থ শ্রেণি)',
    title: 'Cambridge Primary Science, Math & English (Grade 4)',
    subject_code: 'EM-401',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 54,
  },
  {
    id: 'b-engmed-grade5-eng',
    board: 'english_medium',
    class_name: 'Grade 5 (পঞ্চম শ্রেণি)',
    title: 'Cadet Batch English, Math & General Knowledge (Grade 5)',
    subject_code: 'EM-501',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 60,
  },
  {
    id: 'b-engmed-grade68-eng',
    board: 'english_medium',
    class_name: 'Grade 6-8 (জুনিয়র সেকেন্ডারি)',
    title: 'Cambridge Lower Secondary English, Math & Islamiyat (Grade 6-8)',
    subject_code: 'EM-601',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 64,
  },
  {
    id: 'b-engmed-olevel-1',
    board: 'english_medium',
    class_name: 'O-Level / IGCSE (ও-লেভেল)',
    title: 'Cambridge O-Level / IGCSE Islamiyat, English & Arabic',
    subject_code: 'EM-901',
    source_type: 'nctb',
    total_chapters: 4,
    total_questions: 70,
  },
];

export const SEED_CHAPTERS: QBChapter[] = [
  // b-noorani-quran-1
  { id: 'ch-q-1', book_id: 'b-noorani-quran-1', chapter_no: 1, title: 'আরবি হরফ ও মাখরাজ পরিচিতি' },
  { id: 'ch-q-2', book_id: 'b-noorani-quran-1', chapter_no: 2, title: 'হারাকাত, তানভীন ও জযম' },
  { id: 'ch-q-3', book_id: 'b-noorani-quran-1', chapter_no: 3, title: 'মাদ্দের বিবরণ ও প্রকারভেদ' },
  { id: 'ch-q-4', book_id: 'b-noorani-quran-1', chapter_no: 4, title: 'নূন সাকিন ও তানভীনের ৪টি কায়দা' },
  { id: 'ch-q-5', book_id: 'b-noorani-quran-1', chapter_no: 5, title: 'সূরা ফাতিহা ও শেষ ৩টি সূরা' },

  // b-noorani-bangla-1
  { id: 'ch-bn-1', book_id: 'b-noorani-bangla-1', chapter_no: 1, title: 'স্বরবর্ণ ও ব্যঞ্জনবর্ণের সঠিক উচ্চারণ' },
  { id: 'ch-bn-2', book_id: 'b-noorani-bangla-1', chapter_no: 2, title: 'কার চিহ্ন ও ফলা যোগে শব্দ গঠন' },
  { id: 'ch-bn-3', book_id: 'b-noorani-bangla-1', chapter_no: 3, title: 'ছড়া ও কবিতা: ভোর হলো' },
  { id: 'ch-bn-4', book_id: 'b-noorani-bangla-1', chapter_no: 4, title: 'মহানবী (সা.)-এর শিশুকাল' },

  // b-befaq-akaid-ibte
  { id: 'ch-ak-1', book_id: 'b-befaq-akaid-ibte', chapter_no: 1, title: 'কালেমা তাইয়্যিবাহ ও কালেমা শাহাদাত' },
  { id: 'ch-ak-2', book_id: 'b-befaq-akaid-ibte', chapter_no: 2, title: 'ঈমানের সাতটি মূল স্তম্ভ' },
  { id: 'ch-ak-3', book_id: 'b-befaq-akaid-ibte', chapter_no: 3, title: 'ওযুর ফরজ, ওয়াজিব ও সুন্নত' },
  { id: 'ch-ak-4', book_id: 'b-befaq-akaid-ibte', chapter_no: 4, title: 'পাঁচ ওয়াক্ত নামাজের নিয়ম ও রাকাত' },

  // b-noorani-math-1
  { id: 'ch-m-1', book_id: 'b-noorani-math-1', chapter_no: 1, title: '১ থেকে ১০০ পর্যন্ত সংখ্যা গণনা' },
  { id: 'ch-m-2', book_id: 'b-noorani-math-1', chapter_no: 2, title: 'সহজ যোগ ও বিয়োগের ধারণা' },
  { id: 'ch-m-3', book_id: 'b-noorani-math-1', chapter_no: 3, title: 'নামতা (১ থেকে ৫ এর ঘর)' },

  // b-noorani-eng-1
  { id: 'ch-en-1', book_id: 'b-noorani-eng-1', chapter_no: 1, title: 'Alphabet Letters (Capital & Small)' },
  { id: 'ch-en-2', book_id: 'b-noorani-eng-1', chapter_no: 2, title: 'Words & Rhymes' },
  { id: 'ch-en-3', book_id: 'b-noorani-eng-1', chapter_no: 3, title: 'Islamic Greetings & Manners' },

  // b-salsabil-deeni-play
  { id: 'ch-play-1', book_id: 'b-salsabil-deeni-play', chapter_no: 1, title: 'মৌখিক প্রশ্ন: আল্লাহ কে?' },
  { id: 'ch-play-2', book_id: 'b-salsabil-deeni-play', chapter_no: 2, title: 'আরবি হরফ আলিফ থেকে ইয়া' },

  // b-noorani-play-harf
  { id: 'ch-nplay-1', book_id: 'b-noorani-play-harf', chapter_no: 1, title: 'আরবি ২৯টি হরফের মৌখিক উচ্চারণ' },
  { id: 'ch-nplay-2', book_id: 'b-noorani-play-harf', chapter_no: 2, title: 'বাংলা স্বরবর্ণ ও ছড়া' },
  { id: 'ch-nplay-3', book_id: 'b-noorani-play-harf', chapter_no: 3, title: 'ইসলামিক আদব ও সালাম' },

  // b-noorani-nur-ampara
  { id: 'ch-nnur-1', book_id: 'b-noorani-nur-ampara', chapter_no: 1, title: 'নূরানী কায়দা: হারাকাত ও তানভীন' },
  { id: 'ch-nnur-2', book_id: 'b-noorani-nur-ampara', chapter_no: 2, title: 'জযম ও তাশদীদের ব্যবহার' },
  { id: 'ch-nnur-3', book_id: 'b-noorani-nur-ampara', chapter_no: 3, title: 'সূরা ফাতিহা ও ইখলাস' },

  // b-noorani-quran-2 & 3
  { id: 'ch-nq2-1', book_id: 'b-noorani-quran-2', chapter_no: 1, title: 'মাদ্দের ৩ হরফ ও ৪ আলিফ মাদ' },
  { id: 'ch-nq2-2', book_id: 'b-noorani-quran-2', chapter_no: 2, title: 'নূরানী নামাজের মাসআলা ও দু‘আ' },
  { id: 'ch-nq3-1', book_id: 'b-noorani-quran-3', chapter_no: 1, title: 'নাজেরা কুরআন পাঠ ও ওয়াকফের নিয়ম' },
  { id: 'ch-nq3-2', book_id: 'b-noorani-quran-3', chapter_no: 2, title: 'তাজবীদ ও সিফাত পরিচিতি' },

  // b-jatrabari-quran-1
  { id: 'ch-jq1-1', book_id: 'b-jatrabari-quran-1', chapter_no: 1, title: 'হরফের উচ্চারণ ও মাখরাজ (যাত্রাবাড়ী)' },
  { id: 'ch-jq1-2', book_id: 'b-jatrabari-quran-1', chapter_no: 2, title: 'হারাকাত ও হরফ চেনার নিয়ম' },
  { id: 'ch-jq1-3', book_id: 'b-jatrabari-quran-1', chapter_no: 3, title: 'দৈনন্দিন মাসনূন দু‘আ' },

  // b-befaq-tahfiz-quran
  { id: 'ch-btah-1', book_id: 'b-befaq-tahfiz-quran', chapter_no: 1, title: 'তাজবীদের মূলনীতি ও মাখরাজ' },
  { id: 'ch-btah-2', book_id: 'b-befaq-tahfiz-quran', chapter_no: 2, title: 'হিফজুল কুরআনের নিয়মাবলী' },
  { id: 'ch-btah-3', book_id: 'b-befaq-tahfiz-quran', chapter_no: 3, title: '৪০টি নির্বাচিত ছোট হাদিস' },

  // b-befaq-sanad-5
  { id: 'ch-bsan-1', book_id: 'b-befaq-sanad-5', chapter_no: 1, title: 'আকাইদুল ইসলাম ও তাওহীদ' },
  { id: 'ch-bsan-2', book_id: 'b-befaq-sanad-5', chapter_no: 2, title: 'তাহারাতে কিতাব ও ওযু-গোসলের বিধান' },
  { id: 'ch-bsan-3', book_id: 'b-befaq-sanad-5', chapter_no: 3, title: 'সালাতের ওয়াজিব ও সাহু সেজদার মাসআলা' },

  // b-befaq-mut-sarf
  { id: 'ch-bmut-1', book_id: 'b-befaq-mut-sarf', chapter_no: 1, title: 'ইলমুস সরফ: সীগাহ ও বহসের পরিচয়' },
  { id: 'ch-bmut-2', book_id: 'b-befaq-mut-sarf', chapter_no: 2, title: 'মাযী ও মুযারে এর গর্দান' },
  { id: 'ch-bmut-3', book_id: 'b-befaq-mut-sarf', chapter_no: 3, title: 'ইলমুন নাহব: মুরাক্কাব ও মুফরাদ' },

  // b-alia-quran-1 & b-alia-islam-3
  { id: 'ch-aq1-1', book_id: 'b-alia-quran-1', chapter_no: 1, title: 'আরবি হরফ ও মাখরাজ' },
  { id: 'ch-aq1-2', book_id: 'b-alia-quran-1', chapter_no: 2, title: 'মৌখিক দোয়া ও শিষ্টাচার' },
  { id: 'ch-aq3-1', book_id: 'b-alia-islam-3', chapter_no: 1, title: 'সূরা আল-ফাতিহা ও সূরা ফিল' },
  { id: 'ch-aq3-2', book_id: 'b-alia-islam-3', chapter_no: 2, title: 'তাজভীদের সহজ নিয়ম' },

  // b-alia-somaponi-5
  { id: 'ch-asom-1', book_id: 'b-alia-somaponi-5', chapter_no: 1, title: 'কুরআন মাজিদের ৩০তম পারার সূরাসমূহ' },
  { id: 'ch-asom-2', book_id: 'b-alia-somaponi-5', chapter_no: 2, title: 'তাজভীদ ও সুর করে তেলাওয়াত' },

  // b-alia-dakhil-quran
  { id: 'ch-adak-1', book_id: 'b-alia-dakhil-quran', chapter_no: 1, title: 'সূরা আল-বাকারাহ (নির্বাচিত রুকূ)' },
  { id: 'ch-adak-2', book_id: 'b-alia-dakhil-quran', chapter_no: 2, title: 'তাজভীদের উচ্চতর কায়দা' },

  // b-nctb-bangla-1, 2, 3, 5
  { id: 'ch-nbn1-1', book_id: 'b-nctb-bangla-1', chapter_no: 1, title: 'আতা গাছে তোতা পাখি ও ছড়া' },
  { id: 'ch-nbn1-2', book_id: 'b-nctb-bangla-1', chapter_no: 2, title: 'যুক্তবর্ণ ও সহজ বাক্য গঠন' },
  { id: 'ch-nbn2-1', book_id: 'b-nctb-bangla-2', chapter_no: 1, title: 'আমাদের ছোট নদী ও প্রশ্নোত্তর' },
  { id: 'ch-nbn3-1', book_id: 'b-nctb-bangla-3', chapter_no: 1, title: 'রাজা ও তাঁর তিন কন্যা' },
  { id: 'ch-nbn5-1', book_id: 'b-nctb-bangla-5', chapter_no: 1, title: 'এই দেশ এই মানুষ' },
  { id: 'ch-nbn5-2', book_id: 'b-nctb-bangla-5', chapter_no: 2, title: 'সংকল্প কবিতা ও মূলভাব' },

  // b-nctb-math-1 & 5
  { id: 'ch-nm1-1', book_id: 'b-nctb-math-1', chapter_no: 1, title: 'তুলনা ও গণনা (১-৫০)' },
  { id: 'ch-nm1-2', book_id: 'b-nctb-math-1', chapter_no: 2, title: 'যোগ ও বিয়োগের প্রাথমিক ধারণা' },
  { id: 'ch-nm5-1', book_id: 'b-nctb-math-5', chapter_no: 1, title: 'গুণ ও ভাগ সংক্রান্ত সমস্যা' },
  { id: 'ch-nm5-2', book_id: 'b-nctb-math-5', chapter_no: 2, title: 'ভগ্নাংশ ও দশমিক ভগ্নাংশ' },
];

export const SEED_QUESTIONS: QBQuestion[] = [
  // --- TAJWEED & QURAN (b-noorani-quran-1) ---
  {
    id: 'q-taj-1',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'mcq',
    question_text: 'আরবি হরফ মোট কতটি?',
    options: ['২৭টি', '২৮টি', '২৯টি', '৩০টি'],
    answer_text: '২৯টি',
    default_marks: 1,
  },
  {
    id: 'q-taj-2',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'mcq',
    question_text: 'মাখরাজ মোট কতটি?',
    options: ['১৫টি', '১৬টি', '১৭টি', '১৮টি'],
    answer_text: '১৭টি',
    default_marks: 1,
  },
  {
    id: 'q-taj-3',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'fill_in_the_blanks',
    question_text: 'হরফ উচ্চারণের স্থানকে __________ বলে।',
    answer_text: 'মাখরাজ',
    default_marks: 1,
  },
  {
    id: 'q-taj-4',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'one_word',
    question_text: 'হলকের শুরু থেকে কোন কোন হরফ উচ্চারিত হয়?',
    answer_text: 'হামযাহ ও হা (ء، هـ)',
    default_marks: 2,
  },
  {
    id: 'q-taj-5',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-2',
    category_type: 'mcq',
    question_text: 'এক জবর, এক যের, এক পেশকে কী বলে?',
    options: ['তানভীন', 'হারাকাত', 'জযম', 'তাশদীদ'],
    answer_text: 'হারাকাত',
    default_marks: 1,
  },
  {
    id: 'q-taj-6',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-2',
    category_type: 'fill_in_the_blanks',
    question_text: 'দুই জবর, দুই যের, দুই পেশকে __________ বলে।',
    answer_text: 'তানভীন',
    default_marks: 1,
  },
  {
    id: 'q-taj-7',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-3',
    category_type: 'short_question',
    question_text: 'মাদ্দের হরফ কয়টি ও কী কী?',
    answer_text: 'মাদ্দের হরফ ৩টি: আলিফ (ا), ওয়াও (و), ইয়া (ي)। জবরের বামে খালি আলিফ, পেশের বামে জযমওয়ালা ওয়াও, যেরের বামে জযমওয়ালা ইয়া।',
    default_marks: 3,
  },
  {
    id: 'q-taj-8',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-4',
    category_type: 'broad_question',
    question_text: 'নূন সাকিন ও তানভীনের ৪টি কায়দা বিস্তারিত উদাহরণসহ লেখো।',
    answer_text: 'নূন সাকিন ও তানভীনের কায়দা ৪টি: ১. ইজহার, ২. ইদগাম, ৩. ইকলাব, ৪. ইখফা।',
    default_marks: 5,
  },
  {
    id: 'q-taj-9',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-5',
    category_type: 'arabic_writing',
    question_text: 'সূরা ফাতিহার প্রথম ৩টি আয়াত নুকতা ও হারাকাতসহ সুন্দর করে লেখো:',
    answer_text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ ۝ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ ۝ الرَّحْمَٰنِ الرَّحِيمِ',
    default_marks: 5,
  },
  {
    id: 'q-taj-10',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'true_false',
    question_text: 'কলকলাহর হরফ ৫টি: ক্বফ, ত্বর, বা, জীম, দাল।',
    answer_text: 'সত্য',
    default_marks: 1,
  },
  {
    id: 'q-taj-11',
    book_id: 'b-noorani-quran-1',
    chapter_id: 'ch-q-1',
    category_type: 'matching',
    question_text: 'সঠিক মাখরাজের সাথে হরফ মিল করো:',
    left_items: ['১ নম্বর মাখরাজ (হলকের শুরু)', '২ নম্বর মাখরাজ (হলকের মাঝখান)', '৩ নম্বর মাখরাজ (হলকের শেষ)', '৪ নম্বর মাখরাজ (জিহ্বার গোড়া)'],
    right_items: ['হামযাহ, হা (ء، هـ)', 'আইন, হা (ع، ح)', 'গাইন, খা (غ، خ)', 'ক্বফ (ق)'],
    answer_text: '১-হামযাহ হা, ২-আইন হা, ৩-গাইন খা, ৪-ক্বফ',
    default_marks: 4,
  },

  // --- BANGLA (b-noorani-bangla-1) ---
  {
    id: 'q-bn-1',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-1',
    category_type: 'mcq',
    question_text: 'বাংলা বর্ণমালায় মোট স্বরবর্ণ কতটি?',
    options: ['৯টি', '১০টি', '১১টি', '১২টি'],
    answer_text: '১১টি',
    default_marks: 1,
  },
  {
    id: 'q-bn-2',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-1',
    category_type: 'mcq',
    question_text: 'বাংলা বর্ণমালায় মোট ব্যঞ্জনবর্ণ কতটি?',
    options: ['৩৯টি', '৪০টি', '৪১টি', '৪২টি'],
    answer_text: '৩৯টি',
    default_marks: 1,
  },
  {
    id: 'q-bn-3',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-2',
    category_type: 'word_meaning',
    question_text: 'নিচের শব্দগুলোর অর্থ লেখো:',
    options: ['প্রভাত', 'কুসুম', 'আলসে', 'রোজ'],
    answer_text: 'প্রভাত = সকাল, কুসুম = ফুল, আলসে = অলস, রোজ = প্রতিদিন',
    default_marks: 4,
  },
  {
    id: 'q-bn-4',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-2',
    category_type: 'word_meaning',
    question_text: 'বিপরীত শব্দ লেখো:',
    options: ['সকাল', 'ভালো', 'দিন', 'আলো'],
    answer_text: 'সকাল - বিকাল, ভালো - মন্দ, দিন - রাত, আলো - আঁধার',
    default_marks: 4,
  },
  {
    id: 'q-bn-5',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-3',
    category_type: 'broad_question',
    question_text: "'ভোর হলো' কবিতার প্রথম চার লাইন কবি ও কবিতার নামসহ লেখো।",
    answer_text: 'ভোর হলো দোর খোলো / খুকুমণি ওঠো রে! / ওই ডাকে জুঁই-শাখে / ফুল-খুকী ছোট রে!',
    default_marks: 5,
  },
  {
    id: 'q-bn-6',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-4',
    category_type: 'short_question',
    question_text: 'মহানবী হযরত মুহাম্মদ (সা.) কত সালে কোথায় জন্মগ্রহণ করেন?',
    answer_text: 'মহানবী (সা.) ৫৭০ খ্রিস্টাব্দে সৌদি আরবের মক্কা নগরীর বিখ্যাত কুরাইশ বংশে জন্মগ্রহণ করেন।',
    default_marks: 2,
  },
  {
    id: 'q-bn-7',
    book_id: 'b-noorani-bangla-1',
    chapter_id: 'ch-bn-4',
    category_type: 'fill_in_the_blanks',
    question_text: 'আমাদের প্রিয় নবীর পিতার নাম ছিল __________।',
    answer_text: 'আব্দুল্লাহ',
    default_marks: 1,
  },

  // --- AKAID & FIQH (b-befaq-akaid-ibte) ---
  {
    id: 'q-ak-1',
    book_id: 'b-befaq-akaid-ibte',
    chapter_id: 'ch-ak-1',
    category_type: 'one_word',
    question_text: 'কালেমা তাইয়্যিবাহ অর্থসহ মুখে বলো ও খাতায় লেখো।',
    answer_text: 'লা ইলাহা ইল্লাল্লাহু মুহাম্মাদুর রাসুলুল্লাহ (সা.)। অর্থ: আল্লাহ ছাড়া কোনো উপাস্য নেই, মুহাম্মদ (সা.) আল্লাহর রাসূল।',
    default_marks: 2,
  },
  {
    id: 'q-ak-2',
    book_id: 'b-befaq-akaid-ibte',
    chapter_id: 'ch-ak-2',
    category_type: 'mcq',
    question_text: 'প্রধান আসমানী কিতাব কয়টি?',
    options: ['২টি', '৩টি', '৪টি', '৫টি'],
    answer_text: '৪টি',
    default_marks: 1,
  },
  {
    id: 'q-ak-3',
    book_id: 'b-befaq-akaid-ibte',
    chapter_id: 'ch-ak-3',
    category_type: 'short_question',
    question_text: 'ওযুর ফরজ কয়টি ও কী কী?',
    answer_text: 'ওযুর ফরজ ৪টি: ১. সম্পূর্ণ মুখমণ্ডল ধৌত করা, ২. দুই হাতের কনুইসহ ধৌত করা, ৩. মাথার চারভাগের একভাগ মাসেহ করা, ৪. দুই পায়ের টাখনুসহ ধৌত করা।',
    default_marks: 4,
  },
  {
    id: 'q-ak-4',
    book_id: 'b-befaq-akaid-ibte',
    chapter_id: 'ch-ak-4',
    category_type: 'mcq',
    question_text: 'দৈনিক পাঁচ ওয়াক্তে মোট কয় রাকাত ফরজ নামাজ আদায় করতে হয়?',
    options: ['১৫ রাকাত', '১৬ রাকাত', '১৭ রাকাত', '২০ রাকাত'],
    answer_text: '১৭ রাকাত',
    default_marks: 1,
  },
  {
    id: 'q-ak-5',
    book_id: 'b-befaq-akaid-ibte',
    chapter_id: 'ch-ak-3',
    category_type: 'true_false',
    question_text: 'গোসলের ফরজ ৩টি: কুলি করা, নাকে পানি দেওয়া এবং সমস্ত শরীর ভালো করে ধৌত করা।',
    answer_text: 'সত্য',
    default_marks: 1,
  },

  // --- MATHEMATICS (b-noorani-math-1) ---
  {
    id: 'q-m-1',
    book_id: 'b-noorani-math-1',
    chapter_id: 'ch-m-1',
    category_type: 'fill_in_the_blanks',
    question_text: 'সংখ্যাগুলোর মাঝের ঘর পূরণ করো: ২৫, ____, ২৭, ____, ২৯।',
    answer_text: '২৬, ২৮',
    default_marks: 2,
  },
  {
    id: 'q-m-2',
    book_id: 'b-noorani-math-1',
    chapter_id: 'ch-m-2',
    category_type: 'short_question',
    question_text: 'যোগফল নির্ণয় করো: ৩৫ + ২৪ = কত?',
    answer_text: '৫৯',
    default_marks: 2,
  },
  {
    id: 'q-m-3',
    book_id: 'b-noorani-math-1',
    chapter_id: 'ch-m-2',
    category_type: 'short_question',
    question_text: 'বিয়োগফল নির্ণয় করো: ৫০ - ১৮ = কত?',
    answer_text: '৩২',
    default_marks: 2,
  },
  {
    id: 'q-m-4',
    book_id: 'b-noorani-math-1',
    chapter_id: 'ch-m-3',
    category_type: 'broad_question',
    question_text: '৫-এর ঘরের নামতা সুন্দরভাবে খাতায় লেখো।',
    answer_text: '৫×১=৫, ৫×২=১০, ৫×৩=১৫, ৫×৪=২০, ৫×৫=২৫, ৫×৬=৩০, ৫×৭=৩৫, ৫×৮=৪০, ৫×৯=৪৫, ৫×১০=৫০',
    default_marks: 5,
  },

  // --- ENGLISH (b-noorani-eng-1) ---
  {
    id: 'q-en-1',
    book_id: 'b-noorani-eng-1',
    chapter_id: 'ch-en-1',
    category_type: 'fill_in_the_blanks',
    question_text: 'Write the missing small letters: a, b, ___, d, ___, f, g, ___',
    answer_text: 'c, e, h',
    default_marks: 3,
  },
  {
    id: 'q-en-2',
    book_id: 'b-noorani-eng-1',
    chapter_id: 'ch-en-2',
    category_type: 'one_word',
    question_text: 'Write two words starting with letter "B":',
    answer_text: 'Book, Boy',
    default_marks: 2,
  },
  {
    id: 'q-en-3',
    book_id: 'b-noorani-eng-1',
    chapter_id: 'ch-en-3',
    category_type: 'mcq',
    question_text: 'What do Muslims say when meeting someone?',
    options: ['Good Morning', 'Assalamu Alaikum', 'Hello', 'Goodbye'],
    answer_text: 'Assalamu Alaikum',
    default_marks: 1,
  },

  // --- PLAY / NURSERY (b-salsabil-deeni-play) ---
  {
    id: 'q-play-1',
    book_id: 'b-salsabil-deeni-play',
    chapter_id: 'ch-play-1',
    category_type: 'one_word',
    question_text: 'আমাদের সৃষ্টিকর্তা কে?',
    answer_text: 'আল্লাহ তায়ালা',
    default_marks: 2,
  },
  {
    id: 'q-play-2',
    book_id: 'b-salsabil-deeni-play',
    chapter_id: 'ch-play-1',
    category_type: 'one_word',
    question_text: 'আমাদের ধর্মের নাম কী?',
    answer_text: 'ইসলাম',
    default_marks: 2,
  },
  {
    id: 'q-play-3',
    book_id: 'b-salsabil-deeni-play',
    chapter_id: 'ch-play-2',
    category_type: 'arabic_writing',
    question_text: 'আরবি হরফ "আলিফ" থেকে "ছা" পর্যন্ত সুন্দর করে লেখো:',
    answer_text: 'ا  ب  ت  ث',
    default_marks: 4,
  },
];

// ----------------------------------------------------
// DEFAULT EXAM PAPER TEMPLATE GENERATOR
// ----------------------------------------------------
export function createDefaultPaper(madrasah?: any): QBSavedPaper {
  const mName = madrasah?.name || 'আল-জামিয়া আল-ইসলামিয়া মডেল মাদ্রাসা';
  const mAddress = madrasah?.address || 'কলেজ রোড, কুড়িগ্রাম সদর, বাংলাদেশ';

  return {
    id: 'paper-' + Date.now(),
    title: '১ম সাময়িক পরীক্ষা প্রশ্নপত্র - ২০২৬',
    exam_name: '১ম সাময়িক পরীক্ষা - ২০২৬ ইং',
    class_name: 'প্রথম শ্রেণি (Class 1)',
    subject_name: 'কুরআন মাজীদ ও তাজবীদ',
    total_marks: 50,
    time_duration: '২ ঘণ্টা ৩০ মিনিট',
    paper_config: {
      bismillah_type: 'arabic',
      madrasah_name: mName,
      madrasah_address: mAddress,
      exam_title: '১ম সাময়িক পরীক্ষা - ২০২৬ ইং',
      class_name: 'প্রথম শ্রেণি (Class 1)',
      subject_name: 'কুরআন মাজীদ ও তাজবীদ',
      subject_code: '১০১',
      time_duration: '২ ঘণ্টা ৩০ মিনিট',
      target_marks: 50,
      show_student_info_box: false,
      show_instructions: true,
      instructions_text: 'সকল প্রশ্নের উত্তর দেওয়া আবশ্যক। ডান পাশের সংখ্যা প্রশ্নের মান নির্দেশ করে।',
      font_size: 14,
      line_height: 1.45,
      question_gap: 6,
      border_style: 'double',
      style_preset: 'noorani',
    },
    sections_data: [
      {
        id: 'sec-1',
        category_type: 'mcq',
        title: '১। সঠিক উত্তরটিতে টিক চিহ্ন (✓) দাও:',
        layout: '2_col',
        numbering_style: 'bangla_letter',
        direction: 'ltr',
        dotted_lines: 0,
        marks_formula: '১ × ৪ = ৪',
        total_marks: 4,
        questions: [
          {
            id: 'q-taj-1',
            question_text: 'আরবি হরফ মোট কতটি?',
            category_type: 'mcq',
            options: ['২৭টি', '২৮টি', '২৯টি', '৩০টি'],
            answer_text: '২৯টি',
            marks: 1,
          },
          {
            id: 'q-taj-2',
            question_text: 'মাখরাজ মোট কতটি?',
            category_type: 'mcq',
            options: ['১৫টি', '১৬টি', '১৭টি', '১৮টি'],
            answer_text: '১৭টি',
            marks: 1,
          },
          {
            id: 'q-taj-5',
            question_text: 'এক জবর, এক যের, এক পেশকে কী বলে?',
            category_type: 'mcq',
            options: ['তানভীন', 'হারাকাত', 'জযম', 'তাশদীদ'],
            answer_text: 'হারাকাত',
            marks: 1,
          },
          {
            id: 'q-ak-2',
            question_text: 'প্রধান আসমানী কিতাব কয়টি?',
            category_type: 'mcq',
            options: ['২টি', '৩টি', '৪টি', '৫টি'],
            answer_text: '৪টি',
            marks: 1,
          },
        ],
      },
      {
        id: 'sec-2',
        category_type: 'fill_in_the_blanks',
        title: '২। উপযুক্ত শব্দ বসিয়ে শূন্যস্থান পূরণ করো:',
        layout: '1_col',
        numbering_style: 'bangla_letter',
        direction: 'ltr',
        dotted_lines: 0,
        marks_formula: '১ × ৩ = ৩',
        total_marks: 3,
        word_box_options: ['মাখরাজ', 'তানভীন', 'আব্দুল্লাহ'],
        questions: [
          {
            id: 'q-taj-3',
            question_text: 'হরফ উচ্চারণের স্থানকে __________ বলে।',
            category_type: 'fill_in_the_blanks',
            answer_text: 'মাখরাজ',
            marks: 1,
          },
          {
            id: 'q-taj-6',
            question_text: 'দুই জবর, দুই যের, দুই পেশকে __________ বলে।',
            category_type: 'fill_in_the_blanks',
            answer_text: 'তানভীন',
            marks: 1,
          },
          {
            id: 'q-bn-7',
            question_text: 'আমাদের প্রিয় নবীর পিতার নাম ছিল __________।',
            category_type: 'fill_in_the_blanks',
            answer_text: 'আব্দুল্লাহ',
            marks: 1,
          },
        ],
      },
      {
        id: 'sec-3',
        category_type: 'short_question',
        title: '৩। সংক্ষেপে উত্তর দাও:',
        layout: '1_col',
        numbering_style: 'bangla_letter',
        direction: 'ltr',
        dotted_lines: 0,
        marks_formula: '৩ × ২ = ৬',
        total_marks: 6,
        questions: [
          {
            id: 'q-taj-7',
            question_text: 'মাদ্দের হরফ কয়টি ও কী কী?',
            category_type: 'short_question',
            answer_text: 'মাদ্দের হরফ ৩টি: আলিফ, ওয়াও, ইয়া।',
            marks: 3,
          },
          {
            id: 'q-bn-6',
            question_text: 'মহানবী হযরত মুহাম্মদ (সা.) কত সালে কোথায় জন্মগ্রহণ করেন?',
            category_type: 'short_question',
            answer_text: '৫৭০ খ্রিস্টাব্দে মক্কায় জন্মগ্রহণ করেন।',
            marks: 3,
          },
        ],
      },
      {
        id: 'sec-4',
        category_type: 'broad_question',
        title: '৪। বিস্তারিত উত্তর লেখো:',
        layout: '1_col',
        numbering_style: 'bangla_number',
        direction: 'ltr',
        dotted_lines: 0,
        marks_formula: '৫ × ২ = ১০',
        total_marks: 10,
        questions: [
          {
            id: 'q-taj-8',
            question_text: 'নূন সাকিন ও তানভীনের ৪টি কায়দা বিস্তারিত উদাহরণসহ লেখো।',
            category_type: 'broad_question',
            answer_text: 'কায়দা ৪টি: ইজহার, ইদগাম, ইকলাব ও ইখফা।',
            marks: 5,
          },
          {
            id: 'q-ak-3',
            question_text: 'ওযুর ফরজ কয়টি ও কী কী বিস্তারিত ব্যাখ্যা করো।',
            category_type: 'broad_question',
            answer_text: 'ওযুর ফরজ ৪টি।',
            marks: 5,
          },
        ],
      },
      {
        id: 'sec-5',
        category_type: 'arabic_writing',
        title: '৫। আরবি ক্যালিগ্রাফি ও হরফ সুন্দর করে খাতায় লেখো:',
        layout: '1_col',
        numbering_style: 'arabic_number',
        direction: 'rtl',
        dotted_lines: 0,
        marks_formula: '৫ × ১ = ৫',
        total_marks: 5,
        questions: [
          {
            id: 'q-taj-9',
            question_text: 'সূরা ফাতিহার প্রথম ৩টি আয়াত নুকতা ও হারাকাতসহ সুন্দর করে লেখো:',
            category_type: 'arabic_writing',
            answer_text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ ۝ الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ ۝ الرَّحْمَٰنِ الرَّحِيمِ',
            marks: 5,
          },
        ],
      },
    ],
    created_at: new Date().toISOString(),
  };
}

// ----------------------------------------------------
// BENGALI & BOARD NORMALIZATION HELPERS
// ----------------------------------------------------
export const normalizeBengaliText = (text?: string): string => {
  if (!text) return '';
  return text
    .replace(/\u09AF\u09BC/g, '\u09DF') // normalize ya + nukta to yya (য় -> য়)
    .replace(/\u09A1\u09BC/g, '\u09DC') // normalize da + nukta to rra (ড়)
    .replace(/\u09A2\u09BC/g, '\u09DD') // normalize dha + nukta to rha (ঢ়)
    .replace(/['’‘`"]/g, '')            // remove punctuation/apostrophes like তা'লিমুল -> তালিমুল
    .trim()
    .toLowerCase();
};

export const normalizeCategoryType = (raw?: string): string => {
  if (!raw) return 'general';
  const str = normalizeBengaliText(raw);
  if (!str) return 'general';
  if (str === 'all' || str.includes(normalizeBengaliText('সকল'))) return 'all';

  const matches = (...terms: string[]) =>
    terms.some((t) => str.includes(normalizeBengaliText(t)));

  // 1. Poem / Rhyme (before broad_question)
  if (
    str === 'poem' ||
    matches('poem', 'rhyme', 'কবিতা', 'কবির নাম', '৮ লাইন', 'ছড়া', 'ছড়া')
  ) {
    return 'poem';
  }

  // 2. Objective / MCQ
  if (
    str === 'mcq' ||
    matches(
      'mcq',
      'সঠিক উত্তর',
      'টিক',
      'বহুনির্বাচনি',
      'বহুনির্বাচনী',
      'বহুনির্বাচ',
      'multiple choice',
      'choose the correct',
      'objective',
      'সঠিকটির পাশে'
    )
  ) {
    return 'mcq';
  }

  // 3. Fill in the blanks
  if (
    str === 'fill_in_the_blanks' ||
    matches(
      'fill_in_the_blanks',
      'শূন্যস্থান',
      'খালিঘর',
      'খালি ঘর',
      'ফাঁকা ঘর',
      'ঘর পূরণ',
      'fill in the blank',
      'fill in',
      'fill-gap',
      'blank',
      'gaps'
    )
  ) {
    return 'fill_in_the_blanks';
  }

  // 4. True / False
  if (
    str === 'true_false' ||
    matches('true_false', 'সত্য', 'মিথ্যা', 'শুদ্ধ', 'অশুদ্ধ', 'true', 'false')
  ) {
    return 'true_false';
  }

  // 5. Matching
  if (
    str === 'matching' ||
    matches('matching', 'মিলকরণ', 'মিল কর', 'ডান-বাম', 'বাম পাশ', 'column', 'match')
  ) {
    return 'matching';
  }

  // 6. Juktoborno (before grammar_translation)
  if (
    str === 'juktoborno' ||
    matches('juktoborno', 'যুক্তবর্ণ', 'বর্ণ বিশ্লেষণ')
  ) {
    return 'juktoborno';
  }

  // 7. Antonym / Synonym (before word_meaning)
  if (
    str === 'antonym_synonym' ||
    matches(
      'antonym_synonym',
      'বিপরীত শব্দ',
      'সমার্থক',
      'প্রতিশব্দ',
      'opposite',
      'synonym',
      'antonym'
    )
  ) {
    return 'antonym_synonym';
  }

  // 8. Sentence making (before broad_question 'রচনা')
  if (
    str === 'sentence_making' ||
    matches(
      'sentence_making',
      'বাক্য রচনা',
      'বাক্য তৈরি',
      'বাক্য গঠন',
      'make sentence',
      'make sentences',
      'sentences with'
    )
  ) {
    return 'sentence_making';
  }

  // 9. Word meaning
  if (
    str === 'word_meaning' ||
    matches(
      'word_meaning',
      'শব্দার্থ',
      'শব্দের অর্থ',
      'মর্মার্থ',
      'word meaning',
      'meanings of the following words',
      'write the meaning',
      'meaning'
    )
  ) {
    return 'word_meaning';
  }

  // 10. Rearrange (before kids_letters_numbers)
  if (
    str === 'rearrange' ||
    matches('rearrange', 're-arrange', 'এলোমেলো', 'সাজিয়ে লেখ', 'সাজিয়ে লেখ', 'বর্ণ সাজিয়ে')
  ) {
    return 'rearrange';
  }

  // 11. Translation (before grammar_translation)
  if (
    str === 'translation' ||
    matches('translation', 'অনুবাদ', 'তরজমা', 'translate into', 'translate')
  ) {
    return 'translation';
  }

  // 12. Number words / figures (before kids_letters_numbers)
  if (
    str === 'number_words' ||
    matches(
      'number_words',
      'কথায় লেখ',
      'কথায় লেখ',
      'সংখ্যায় লিখ',
      'সংখ্যায় লিখ',
      'সংখ্যায় লেখ',
      'সংখ্যায় লেখ',
      'in words',
      'in figures'
    )
  ) {
    return 'number_words';
  }

  // 13. Geometry (before math_solve)
  if (
    str === 'geometry' ||
    matches('geometry', 'জ্যামিতি', 'চিত্রসহ সংজ্ঞা')
  ) {
    return 'geometry';
  }

  // 14. Math solve
  if (
    str === 'math_solve' ||
    matches(
      'math_solve',
      'সমাধান',
      'অঙ্ক',
      'যোগ',
      'বিয়োগ',
      'বিয়োগ',
      'গুণ',
      'ভাগ',
      'সরল',
      'নামতা',
      'solve',
      'calculate'
    )
  ) {
    return 'math_solve';
  }

  // 15. Kids letters & early numbers (Play/Nursery)
  if (
    str === 'kids_letters_numbers' ||
    matches(
      'kids_letters_numbers',
      'আগের বর্ণ',
      'পরের বর্ণ',
      '১১ ভাগের বর্ণ',
      'জোড় সংখ্যা',
      'জোড় সংখ্যা',
      'বিজোড় সংখ্যা',
      'বিজোড় সংখ্যা',
      'বর্ণ দিয়ে শব্দ',
      'স্বরবর্ণ',
      'ব্যঞ্জনবর্ণ',
      'alphabet',
      'missing letter'
    )
  ) {
    return 'kids_letters_numbers';
  }

  // 16. Grammar (Madrasah/English/Bangla grammar)
  if (
    str === 'grammar_translation' ||
    matches(
      'grammar_translation',
      'বচন পরিবর্তন',
      'লিঙ্গ পরিবর্তন',
      'সন্ধি',
      'ব্যাকরণ',
      'grammar',
      'তাহকীক',
      'তারকীব',
      'সীগাহ',
      'واحد',
      'جمع'
    )
  ) {
    return 'grammar_translation';
  }

  // 17. Arabic writing
  if (
    str === 'arabic_writing' ||
    matches('arabic_writing', 'আরবি হরফ', 'হরফ', 'ইবারত', 'arabic', 'হরকত', 'ক্যালিগ্রাফি', 'আয়াত', 'সূরা')
  ) {
    return 'arabic_writing';
  }

  // 18. One word
  if (
    str === 'one_word' ||
    matches('one_word', 'এক কথায়', 'এক কথায়', 'এককথায়', 'এককথায়', 'এক বাক্যে', 'one word')
  ) {
    return 'one_word';
  }

  // 19. Short question
  if (
    str === 'short_question' ||
    matches(
      'short_question',
      'সংক্ষিপ্ত',
      'অল্প কথায়',
      'অল্প কথায়',
      'short question',
      'প্রশ্নগুলোর উত্তর',
      'প্রশ্ন গুলোর উত্তর',
      'প্রশ্নের উত্তর',
      'short',
      'মৌখিক',
      'সাধারণ প্রশ্ন',
      'answer the question',
      'answer the following'
    )
  ) {
    return 'short_question';
  }

  // 20. Broad / Creative / Essay / Letter / Paragraph
  if (
    str === 'broad_question' ||
    matches(
      'broad_question',
      'বর্ণনামূলক',
      'রচনামূলক',
      'রচনামুলক',
      'বিস্তারিত',
      'সৃজনশীল',
      'ভাবসম্প্রসারণ',
      'সারাংশ',
      'রচনা',
      'অনুচ্ছেদ',
      'দরখাস্ত',
      'আবেদনপত্র',
      'চিঠি',
      'পত্র',
      'paragraph',
      'letter',
      'application',
      'essay',
      'composition',
      'broad',
      'creative'
    )
  ) {
    return 'broad_question';
  }

  return 'general';
};

export const normalizeBoardId = (boardInput?: string): string => {
  if (!boardInput) return 'all';
  const str = normalizeBengaliText(boardInput);
  const hasAny = (...terms: string[]) => terms.some((t) => str.includes(normalizeBengaliText(t)));

  if (str === 'all' || str === 'সকল' || hasAny('সকল বোর্ড')) return 'all';

  if (str === 'hayatul_ulya' || hasAny('হাইআতুল', 'হাইয়াতুল', 'হাইয়াতুল', 'hayat')) {
    return 'hayatul_ulya';
  }
  if (str === 'kawmi' || hasAny('দারুল উলুম', 'darse nizami')) {
    return 'kawmi';
  }
  if (str === 'hafizi' || hasAny('হাফিজি', 'হাফেজী', 'তাহফিজুল কুরআন শিক্ষা বোর্ড')) {
    return 'hafizi';
  }
  if (str === 'english_medium' || hasAny('ইংলিশ মিডিয়াম', 'ইংলিশ মিডিয়াম', 'english medium', 'ক্যাডেট')) {
    return 'english_medium';
  }
  if (hasAny('chattogram', 'ctg', 'চট্টগ্রাম')) {
    return 'noorani_ctg';
  }
  if (hasAny('jatrabari', 'যাত্রাবাড়ী', 'যাত্রাবাড়ি')) {
    return 'noorani_jatrabari';
  }
  if (hasAny('jamjam', 'জমজম')) {
    return 'jamjam';
  }
  if (hasAny('salsabil', 'সালসাবিল', 'ইতমিনান', 'আন-নূর', 'আন নূর')) {
    return 'salsabil_jamjam';
  }
  if (hasAny('noorani', 'নূরানী', 'নুরানী', 'তাঈলিমুল', 'তালিমুল')) {
    return 'noorani_ctg';
  }
  if (hasAny('befaq', 'বেফাক', 'কওমি', 'কওমী')) {
    return 'befaq';
  }
  // Alia / Madrasah Education Board MUST be checked BEFORE nctb / সরকারি
  if (hasAny('alia', 'আলি', 'ইবতেদা', 'দাখিল', 'মাদ্রাসা শিক্ষা বোর্ড')) {
    return 'alia';
  }
  if (hasAny('nctb', 'এনসিটিবি', 'স্কুল', 'সরকারি', 'প্রাথমিক শিক্ষা')) {
    return 'nctb';
  }

  return str;
};

export const doesBoardMatch = (bookBoard?: string, targetBoard?: string): boolean => {
  if (!targetBoard || targetBoard === 'all') return true;
  if (!bookBoard) return false;

  const targetNorm = normalizeBoardId(targetBoard);
  const bookNorm = normalizeBoardId(bookBoard);

  if (targetNorm === bookNorm) return true;

  // Allow Kawmi board filter to include Befaq & Kawmi books so teachers see the full Qawmi library
  if (targetNorm === 'kawmi' && (bookNorm === 'befaq' || bookNorm === 'hayatul_ulya')) return true;

  // Direct string equality after text normalization
  const cleanTarget = normalizeBengaliText(targetBoard);
  const cleanBook = normalizeBengaliText(bookBoard);
  if (cleanBook === cleanTarget) return true;

  // Check board definition in SUPPORTED_BOARDS
  const targetObj = SUPPORTED_BOARDS.find((b) => b.id === targetBoard || b.name === targetBoard);
  if (targetObj) {
    if (bookBoard === targetObj.name || bookBoard === targetObj.id) return true;
    if (cleanBook.includes(normalizeBengaliText(targetObj.name)) || normalizeBengaliText(targetObj.name).includes(cleanBook)) {
      return true;
    }
  }

  return false;
};

export const doesClassMatch = (bookClass?: string, targetClass?: string): boolean => {
  if (!targetClass || targetClass === 'all' || targetClass.includes('সকল')) return true;
  if (!bookClass) return false;

  const normBook = normalizeBengaliText(bookClass);
  const normTarget = normalizeBengaliText(targetClass);

  if (normBook === normTarget) return true;
  if (normBook.includes(normTarget) || normTarget.includes(normBook)) return true;

  // Precise Keyword / Number matching without false-matching '১' with '১০' or 'দাখিল' with 'দাখিল ৬ষ্ঠ'
  const classKeywords = [
    { keys: ['প্লে', 'play', 'playgroup', 'প্রাক-প্রাথমিক', 'pre-primary'], id: 'play' },
    { keys: ['নার্সারী', 'নার্সারি', 'nursery', 'kg'], id: 'nursery' },
    { keys: ['প্রথম', 'class 1', 'grade 1', 'standard 1', '১ম', 'ibte 1', '1st year', '১ম-৫ম'], id: 'c1' },
    { keys: ['দ্বিতীয়', 'দ্বিতিয়', 'class 2', 'grade 2', 'standard 2', '২য়', '২য়', 'ibte 2', '2nd year'], id: 'c2' },
    { keys: ['তৃতীয়', 'তৃতিয়', 'class 3', 'grade 3', 'standard 3', '৩য়', '৩য়', 'ibte 3', '3rd year'], id: 'c3' },
    { keys: ['চতুর্থ', 'class 4', 'grade 4', 'standard 4', '৪র্থ', 'ibte 4', '4th year'], id: 'c4' },
    { keys: ['পঞ্চম', 'class 5', 'grade 5', 'standard 5', '৫ম', 'ibte 5', 'সমাপনী', '5th year'], id: 'c5' },
    { keys: ['তাইসির', 'তাইসীর', 'taisir'], id: 'befaq_taisir' },
    { keys: ['ষষ্ঠ', 'class 6', 'grade 6', '৬ষ্ঠ', 'দাখিল ৬'], id: 'c6' },
    { keys: ['সপ্তম', 'class 7', 'grade 7', '৭ম', 'দাখিল ৭'], id: 'c7' },
    { keys: ['অষ্টম', 'class 8', 'grade 8', '৮ম', 'দাখিল ৮'], id: 'c8' },
    { keys: ['নবম', 'দশম', '৯ম', '১০ম', 'class 9', 'class 10', 'দাখিল ৯', 'দাখিল ১০', 'ssc', 'o-level', 'igcse'], id: 'c910' },
    { keys: ['তাহফিজ', 'হিফজ', 'হাদিস ও হিফজ', 'tahfiz', 'হীফজ'], id: 'tahfiz' },
    { keys: ['মুতাওয়াসসিতাহ', 'মুতাওয়াসসিতাহ', 'mutawassitah', 'মিযান', 'নাহবেমীর'], id: 'befaq_mut' },
    { keys: ['সানাবিয়্যাহ', 'সানাবিয়্যাহ', 'সানিয়াহ', 'sanawiyyah', 'কাফিয়া', 'কাফিয়া'], id: 'befaq_san' },
    { keys: ['ফযীলত', 'তাকমীল', 'তাকমিল', 'দাওরা', 'dawra', 'fazilat', 'জালালাইন'], id: 'befaq_tak' },
  ];

  for (const group of classKeywords) {
    const targetHas = group.keys.some((k) => normTarget.includes(normalizeBengaliText(k)));
    const bookHas = group.keys.some((k) => normBook.includes(normalizeBengaliText(k)));
    if (targetHas && bookHas) {
      return true;
    }
  }

  return false;
};

// ----------------------------------------------------
// SERVICE METHODS
// ----------------------------------------------------
export const questionBankService = {
  /**
   * Fetch books by Board and Class with smart normalization.
   * Supabase qb_books strictly take priority and populated books (total_questions > 0) sort first.
   */
  async getBooks(board = 'all', className?: string): Promise<QBBook[]> {
    if (!cachedAllBooksList) {
      let supabaseBooks: QBBook[] = [];

      try {
        const { data, error } = await supabase
          .from('qb_books')
          .select('*')
          .order('total_questions', { ascending: false })
          .order('title', { ascending: true });
        if (!error && data && data.length > 0) {
          supabaseBooks = data as QBBook[];
        }
      } catch (e) {
        console.warn('qb_books table lookup fallback:', e);
      }

      cachedSupabaseBookIds = new Set(supabaseBooks.map((b) => b.id));

      const combinedMap = new Map<string, QBBook>();
      const seenSignatureSet = new Set<string>();

      const getBookSignature = (b: QBBook) =>
        `${normalizeBoardId(b.board)}||${normalizeBengaliText(b.class_name)}||${normalizeBengaliText(b.title)}`;

      const addBookIfUnique = (b: QBBook) => {
        const sig = getBookSignature(b);
        if (!combinedMap.has(b.id) && !seenSignatureSet.has(sig)) {
          combinedMap.set(b.id, b);
          seenSignatureSet.add(sig);
        }
      };

      // Strict priority: Supabase qb_books first, then SEED_BOOKS, then ALL_385_BOOKS
      supabaseBooks.forEach(addBookIfUnique);
      SEED_BOOKS.forEach(addBookIfUnique);
      ALL_385_BOOKS.forEach(addBookIfUnique);

      // Sort populated real books first (Supabase + total_questions > 0 first)
      cachedAllBooksList = Array.from(combinedMap.values()).sort((a, b) => {
        const aPop = (a.total_questions || 0) > 0 ? 1 : 0;
        const bPop = (b.total_questions || 0) > 0 ? 1 : 0;
        if (aPop !== bPop) return bPop - aPop;

        const aSup = cachedSupabaseBookIds.has(a.id) ? 1 : 0;
        const bSup = cachedSupabaseBookIds.has(b.id) ? 1 : 0;
        if (aSup !== bSup) return bSup - aSup;

        return (b.total_questions || 0) - (a.total_questions || 0);
      });
    }

    return cachedAllBooksList.filter((b) => {
      const matchBoard = doesBoardMatch(b.board, board);
      const matchClass = doesClassMatch(b.class_name, className);
      return matchBoard && matchClass;
    });
  },

  /**
   * Fetch all chapters across the entire library (rarely needed; prefer getChapters(bookId))
   */
  async getAllChapters(): Promise<QBChapter[]> {
    let supabaseChapters: QBChapter[] = [];

    try {
      const { data, error } = await supabase.from('qb_chapters').select('*').order('chapter_no', { ascending: true });
      if (!error && data && data.length > 0) {
        supabaseChapters = data as QBChapter[];
      }
    } catch (e) {
      console.warn('qb_chapters lookup error:', e);
    }

    const chapterMap = new Map<string, QBChapter>();
    supabaseChapters.forEach((c) => chapterMap.set(c.id, c));
    SEED_CHAPTERS.forEach((c) => {
      if (!chapterMap.has(c.id)) {
        chapterMap.set(c.id, c);
      }
    });

    return Array.from(chapterMap.values());
  },

  /**
   * Fetch chapters of a specific book or list of books (cached per bookId)
   */
  async getChapters(bookIdOrIds?: string | string[]): Promise<QBChapter[]> {
    if (!bookIdOrIds || bookIdOrIds === 'all') {
      return [];
    }

    if (typeof bookIdOrIds === 'string' && bookChaptersCache.has(bookIdOrIds)) {
      return bookChaptersCache.get(bookIdOrIds)!;
    }

    const targetIds = Array.isArray(bookIdOrIds) ? bookIdOrIds : [bookIdOrIds];
    if (targetIds.length === 0) return [];

    let supabaseChapters: QBChapter[] = [];

    try {
      const { data, error } = await supabase
        .from('qb_chapters')
        .select('*')
        .in('book_id', targetIds)
        .order('chapter_no', { ascending: true });

      if (!error && data && data.length > 0) {
        supabaseChapters = data as QBChapter[];
      }
    } catch (e) {
      console.warn('qb_chapters table lookup fallback to seed data:', e);
    }

    // Merge with seed chapters
    const chapterMap = new Map<string, QBChapter>();
    supabaseChapters.forEach((c) => chapterMap.set(c.id, c));
    SEED_CHAPTERS.filter((c) => targetIds.includes(c.book_id)).forEach((c) => {
      if (!chapterMap.has(c.id)) {
        chapterMap.set(c.id, c);
      }
    });

    // For books without DB/seed chapters, auto-generate standard chapters
    targetIds.forEach((bId) => {
      const hasChapters = Array.from(chapterMap.values()).some((c) => c.book_id === bId);
      if (!hasChapters) {
        const bookObj =
          cachedAllBooksList?.find((b) => b.id === bId) ||
          ALL_385_BOOKS.find((b) => b.id === bId) ||
          SEED_BOOKS.find((b) => b.id === bId);
        const dynamicChapters = generateChaptersForBook(bId, bookObj?.title || '', bookObj?.total_chapters);
        dynamicChapters.forEach((c) => chapterMap.set(c.id, c));
      }
    });

    const result = Array.from(chapterMap.values());
    if (typeof bookIdOrIds === 'string') {
      bookChaptersCache.set(bookIdOrIds, result);
    }
    return result;
  },

  /**
   * Fetch questions for a single book (cached, paginated up to 2000 rows, zero synthetic pollution).
   * Never fetches all 454 books at once when bookId === 'all' without bookIds.
   */
  async getQuestions(filter: {
    bookId?: string;
    bookIds?: string[];
    chapterId?: string;
    categoryType?: string;
    search?: string;
    limit?: number;
    institutionId?: string;
    questionFormat?: string;
    cognitiveLevel?: string;
    sourceType?: string;
    sourceName?: string;
    examYear?: string | number;
    difficulty?: string;
  }): Promise<QBQuestion[]> {
    const hasSingleBook = Boolean(filter.bookId && filter.bookId !== 'all');
    const targetBookIds = hasSingleBook
      ? [filter.bookId!]
      : filter.bookIds && filter.bookIds.length > 0
      ? filter.bookIds.slice(0, 6)
      : null;

    // Never hang browser by fetching all 454 books at once
    if (!targetBookIds || targetBookIds.length === 0) {
      return [];
    }

    let pool: QBQuestion[] = [];

    if (hasSingleBook) {
      const bId = filter.bookId!;
      if (bookQuestionsCache.has(bId)) {
        pool = bookQuestionsCache.get(bId)!;
      } else {
        const qMap = new Map<string, QBQuestion>();

        try {
          const { data: page1, error: err1 } = await supabase
            .from('qb_questions')
            .select('*')
            .eq('book_id', bId)
            .range(0, 999);

          if (!err1 && page1 && page1.length > 0) {
            (page1 as QBQuestion[]).forEach((q) => qMap.set(q.id, q));

            // Paginate second batch if book has >= 1000 questions
            if (page1.length === 1000) {
              const { data: page2, error: err2 } = await supabase
                .from('qb_questions')
                .select('*')
                .eq('book_id', bId)
                .range(1000, 1999);
              if (!err2 && page2 && page2.length > 0) {
                (page2 as QBQuestion[]).forEach((q) => qMap.set(q.id, q));
              }
            }
          }
        } catch (e) {
          console.warn('qb_questions table lookup fallback to seed data:', e);
        }

        // Only consult seed when Supabase returned 0 rows for this book
        if (qMap.size === 0) {
          SEED_QUESTIONS.forEach((q) => {
            if (q.book_id === bId && !qMap.has(q.id)) {
              qMap.set(q.id, q);
            }
          });
        }

        // CRITICAL: Only synthesize fallback questions when qMap.size === 0 (never pollute real Supabase books!)
        if (qMap.size === 0) {
          const bookObj =
            cachedAllBooksList?.find((b) => b.id === bId) ||
            ALL_385_BOOKS.find((b) => b.id === bId) ||
            SEED_BOOKS.find((b) => b.id === bId) || {
              id: bId,
              board: '',
              class_name: '',
              title: 'পাঠ্যবই',
              source_type: 'easyqbd' as const,
              total_chapters: 4,
              total_questions: 32,
            };
          const bookChapters = await this.getChapters(bId);
          const generated = generateQuestionsForBook(bookObj as QBBook, bookChapters);
          generated.forEach((q) => {
            if (!qMap.has(q.id)) qMap.set(q.id, q);
          });
        }

        pool = Array.from(qMap.values());
        bookQuestionsCache.set(bId, pool);
      }
    } else {
      // Multi-book bounded fetch
      const qMap = new Map<string, QBQuestion>();
      try {
        const { data, error } = await supabase
          .from('qb_questions')
          .select('*')
          .in('book_id', targetBookIds)
          .limit(filter.limit || 120);
        if (!error && data && data.length > 0) {
          (data as QBQuestion[]).forEach((q) => qMap.set(q.id, q));
        }
      } catch (e) {
        console.warn('qb_questions multi-book fallback:', e);
      }
      if (qMap.size === 0) {
        SEED_QUESTIONS.forEach((q) => {
          if (targetBookIds.includes(q.book_id) && !qMap.has(q.id)) {
            qMap.set(q.id, q);
          }
        });
      }
      pool = Array.from(qMap.values());
    }

    let results = pool;

    if (filter.chapterId && filter.chapterId !== 'all') {
      results = results.filter((q) => q.chapter_id === filter.chapterId);
    }

    if (filter.categoryType && filter.categoryType !== 'all') {
      const rawTarget = filter.categoryType.trim();
      const normTarget = normalizeCategoryType(rawTarget);
      results = results.filter(
        (q) =>
          (q.category_type || '').trim() === rawTarget ||
          normalizeCategoryType(q.category_type) === normTarget
      );
    }

    if (filter.institutionId) {
      results = results.filter(
        (q) => !q.institution_id || q.institution_id === filter.institutionId
      );
    }

    if (filter.questionFormat && filter.questionFormat !== 'all') {
      results = results.filter((q) => q.question_format === filter.questionFormat);
    }

    if (filter.cognitiveLevel && filter.cognitiveLevel !== 'all') {
      results = results.filter((q) => q.cognitive_level === filter.cognitiveLevel);
    }

    if (filter.sourceType && filter.sourceType !== 'all') {
      results = results.filter((q) => q.source_type === filter.sourceType);
    }

    if (filter.sourceName && filter.sourceName !== 'all') {
      const targetSrc = filter.sourceName.toLowerCase();
      results = results.filter((q) => (q.source_name || '').toLowerCase().includes(targetSrc));
    }

    if (filter.examYear && filter.examYear !== 'all') {
      const yr = String(filter.examYear);
      results = results.filter((q) => String(q.exam_year || '') === yr);
    }

    if (filter.difficulty && filter.difficulty !== 'all') {
      results = results.filter((q) => q.difficulty === filter.difficulty);
    }

    if (filter.search && filter.search.trim()) {
      const s = filter.search.toLowerCase().trim();
      results = results.filter(
        (q) =>
          q.question_text?.toLowerCase().includes(s) ||
          q.cq_stem?.toLowerCase().includes(s) ||
          q.answer_text?.toLowerCase().includes(s) ||
          q.category_type?.toLowerCase().includes(s) ||
          q.source_name?.toLowerCase().includes(s) ||
          q.options?.some((opt) => opt.toLowerCase().includes(s))
      );
    }

    if (filter.limit && results.length > filter.limit) {
      results = results.slice(0, filter.limit);
    }

    return results;
  },

  /**
   * Clear in-memory cached questions for a book (or all books) after upload/edit
   */
  clearBookQuestionsCache(bookId?: string): void {
    if (bookId) {
      bookQuestionsCache.delete(bookId);
    } else {
      bookQuestionsCache.clear();
    }
  },

  /**
   * Insert a single question into Supabase qb_questions
   */
  async insertQuestion(
    payload: Omit<QBQuestion, 'id'>
  ): Promise<{ success: boolean; data?: QBQuestion; error?: string }> {
    try {
      const cleanPayload: Record<string, any> = {
        book_id: payload.book_id,
        chapter_id: payload.chapter_id || null,
        category_type: payload.category_type,
        question_text: payload.question_text,
        options: payload.options && payload.options.length > 0 ? payload.options : null,
        answer_text: payload.answer_text || null,
        default_marks: Number(payload.default_marks) || 1,
        left_items: payload.left_items || null,
        right_items: payload.right_items || null,
        question_format: payload.question_format || null,
        cq_stem: payload.cq_stem || null,
        cq_sub_questions:
          payload.cq_sub_questions && payload.cq_sub_questions.length > 0
            ? payload.cq_sub_questions
            : null,
        cognitive_level: payload.cognitive_level || null,
        mcq_subtype: payload.mcq_subtype || null,
        source_type: payload.source_type || null,
        source_name: payload.source_name || null,
        exam_year: payload.exam_year ? Number(payload.exam_year) || null : null,
        difficulty: payload.difficulty || null,
        image_url: payload.image_url || null,
        institution_id: payload.institution_id || null,
      };
      const { data, error } = await supabase
        .from('qb_questions')
        .insert(cleanPayload)
        .select('*')
        .single();
      if (error) return { success: false, error: error.message };
      this.clearBookQuestionsCache(payload.book_id);
      return { success: true, data: data as QBQuestion };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Insert failed' };
    }
  },

  /**
   * Bulk insert questions in chunks of 100 into Supabase qb_questions
   */
  async bulkInsertQuestions(
    rows: Array<Omit<QBQuestion, 'id'>>,
    onProgress?: (inserted: number, total: number) => void
  ): Promise<{ success: boolean; inserted: number; failed: number; error?: string }> {
    const CHUNK = 100;
    let inserted = 0;
    let failed = 0;
    let lastErr: string | undefined;
    const touchedBooks = new Set<string>();

    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK).map((r) => {
        if (r.book_id) touchedBooks.add(r.book_id);
        return {
          book_id: r.book_id,
          chapter_id: r.chapter_id || null,
          category_type: r.category_type,
          question_text: r.question_text,
          options: r.options && r.options.length > 0 ? r.options : null,
          answer_text: r.answer_text || null,
          default_marks: Number(r.default_marks) || 1,
          left_items: r.left_items || null,
          right_items: r.right_items || null,
          question_format: r.question_format || null,
          cq_stem: r.cq_stem || null,
          cq_sub_questions:
            r.cq_sub_questions && r.cq_sub_questions.length > 0
              ? r.cq_sub_questions
              : null,
          cognitive_level: r.cognitive_level || null,
          mcq_subtype: r.mcq_subtype || null,
          source_type: r.source_type || null,
          source_name: r.source_name || null,
          exam_year: r.exam_year ? Number(r.exam_year) || null : null,
          difficulty: r.difficulty || null,
          image_url: r.image_url || null,
          institution_id: r.institution_id || null,
        };
      });
      try {
        const { error } = await supabase.from('qb_questions').insert(slice);
        if (error) {
          failed += slice.length;
          lastErr = error.message;
        } else {
          inserted += slice.length;
        }
      } catch (e: any) {
        failed += slice.length;
        lastErr = e?.message || 'Chunk insert error';
      }
      onProgress?.(inserted + failed, rows.length);
    }

    touchedBooks.forEach((bId) => this.clearBookQuestionsCache(bId));
    return { success: inserted > 0 && failed === 0, inserted, failed, error: lastErr };
  },

  /**
   * Distinct board values directly from qb_books (gracefully falls back to SUPPORTED_BOARDS)
   */
  async getDistinctBoards(): Promise<string[]> {
    try {
      const { data, error } = await supabase.from('qb_books').select('board').limit(2000);
      if (!error && data && data.length > 0) {
        const set = new Set<string>();
        data.forEach((r: any) => {
          const b = String(r?.board || '').trim();
          if (b) set.add(b);
        });
        if (set.size > 0) return Array.from(set).sort();
      }
    } catch {
      // ignore fallback below
    }
    return SUPPORTED_BOARDS.filter((b) => b.id !== 'all').map((b) => b.name);
  },

  /**
   * Save Question Paper to Supabase and LocalStorage
   */
  async savePaper(paper: QBSavedPaper, madrasaId?: string): Promise<{ success: boolean; id: string }> {
    const paperToSave: QBSavedPaper = {
      ...paper,
      madrasa_id: madrasaId || paper.madrasa_id,
      updated_at: new Date().toISOString(),
    };

    // 1. Always save in localStorage for instant reliability
    try {
      const existing = localStorage.getItem('deenora_saved_question_papers');
      const list: QBSavedPaper[] = existing ? JSON.parse(existing) : [];
      const index = list.findIndex((p) => p.id === paperToSave.id);
      if (index >= 0) {
        list[index] = paperToSave;
      } else {
        list.unshift(paperToSave);
      }
      localStorage.setItem('deenora_saved_question_papers', JSON.stringify(list.slice(0, 30)));
    } catch (lsErr) {
      console.warn('LocalStorage save failed:', lsErr);
    }

    // 2. Save in Supabase
    try {
      const { data, error } = await supabase
        .from('qb_saved_papers')
        .upsert(
          {
            id: paperToSave.id,
            madrasa_id: paperToSave.madrasa_id,
            title: paperToSave.title,
            exam_name: paperToSave.exam_name,
            class_name: paperToSave.class_name,
            subject_name: paperToSave.subject_name,
            total_marks: paperToSave.total_marks,
            time_duration: paperToSave.time_duration,
            paper_config: paperToSave.paper_config,
            sections_data: paperToSave.sections_data,
            updated_at: paperToSave.updated_at,
          },
          { onConflict: 'id' }
        )
        .select('id')
        .single();

      if (!error && data?.id) {
        return { success: true, id: data.id };
      }
    } catch (e) {
      console.warn('Supabase save error (saved in local fallback):', e);
    }

    return { success: true, id: paperToSave.id };
  },

  /**
   * Load Saved Papers for a Madrasa
   */
  async getSavedPapers(madrasaId?: string): Promise<QBSavedPaper[]> {
    let supabaseList: QBSavedPaper[] = [];

    if (madrasaId) {
      try {
        const { data, error } = await supabase
          .from('qb_saved_papers')
          .select('*')
          .eq('madrasa_id', madrasaId)
          .order('updated_at', { ascending: false });
        if (!error && data) {
          supabaseList = data as QBSavedPaper[];
        }
      } catch (e) {
        console.warn('Failed to load saved papers from Supabase:', e);
      }
    }

    // LocalStorage papers
    let localList: QBSavedPaper[] = [];
    try {
      const raw = localStorage.getItem('deenora_saved_question_papers');
      if (raw) localList = JSON.parse(raw);
    } catch (e) {}

    // Merge by id
    const map = new Map<string, QBSavedPaper>();
    [...supabaseList, ...localList].forEach((p) => {
      if (p.id && !map.has(p.id)) {
        map.set(p.id, p);
      }
    });

    return Array.from(map.values());
  },

  /**
   * Delete a saved paper
   */
  async deleteSavedPaper(paperId: string): Promise<boolean> {
    try {
      await supabase.from('qb_saved_papers').delete().eq('id', paperId);
    } catch (e) {}

    try {
      const raw = localStorage.getItem('deenora_saved_question_papers');
      if (raw) {
        const list: QBSavedPaper[] = JSON.parse(raw);
        const filtered = list.filter((p) => p.id !== paperId);
        localStorage.setItem('deenora_saved_question_papers', JSON.stringify(filtered));
      }
    } catch (e) {}

    return true;
  },

  /**
   * 1-Click Auto Question Paper Generator (Supports 20, 50, 75, and 100 marks balanced distribution)
   */
  async autoGenerateExam(criteria: {
    bookId: string;
    chapterIds?: string[];
    mcqCount?: number;
    fillBlankCount?: number;
    shortCount?: number;
    broadCount?: number;
    matchingCount?: number;
    arabicCount?: number;
    targetMarks?: number;
  }): Promise<PaperSection[]> {
    const allQuestions = await this.getQuestions({ bookId: criteria.bookId });

    const hasExplicitChapters = !!(
      criteria.chapterIds &&
      criteria.chapterIds.length > 0 &&
      !criteria.chapterIds.includes('all')
    );

    const chapterFiltered = hasExplicitChapters
      ? allQuestions.filter((q) => criteria.chapterIds!.includes(q.chapter_id))
      : allQuestions;

    const activePool = chapterFiltered.length > 0 ? chapterFiltered : allQuestions;

    const pickRandom = (qs: QBQuestion[], count: number) => {
      const shuffled = [...qs].sort(() => 0.5 - Math.random());
      return shuffled.slice(0, count);
    };

    const getPoolForPredicate = (predicate: (q: QBQuestion) => boolean, count: number) => {
      const primary = activePool.filter(predicate);
      if (hasExplicitChapters || primary.length >= count) {
        return primary;
      }
      return allQuestions.filter(predicate);
    };

    // Determine target marks & counts
    const target = criteria.targetMarks || 100;
    const hasArabicQs = activePool.some(q => normalizeCategoryType(q.category_type) === 'arabic_writing');

    let mcqTarget = criteria.mcqCount;
    let fbTarget = criteria.fillBlankCount;
    let sqTarget = criteria.shortCount;
    let bqTarget = criteria.broadCount;
    let matchTarget = criteria.matchingCount;
    let arTarget = criteria.arabicCount;

    if (
      mcqTarget === undefined &&
      fbTarget === undefined &&
      sqTarget === undefined &&
      bqTarget === undefined &&
      matchTarget === undefined &&
      arTarget === undefined
    ) {
      if (target === 20) {
        mcqTarget = 5;
        fbTarget = 5;
        sqTarget = 2;
        bqTarget = 1;
        matchTarget = 0;
        arTarget = 0;
      } else if (target === 50) {
        mcqTarget = 10;
        fbTarget = 5;
        sqTarget = 5;
        bqTarget = 3;
        matchTarget = 1;
        arTarget = hasArabicQs ? 2 : 0;
      } else if (target === 75) {
        mcqTarget = 15;
        fbTarget = 10;
        sqTarget = 8;
        bqTarget = 5;
        matchTarget = 1;
        arTarget = hasArabicQs ? 2 : 0;
      } else {
        // 100 marks
        mcqTarget = 15;
        fbTarget = 10;
        sqTarget = 10;
        bqTarget = 7;
        matchTarget = 1;
        arTarget = hasArabicQs ? 3 : 0;
      }
    } else {
      mcqTarget = mcqTarget ?? 0;
      fbTarget = fbTarget ?? 0;
      sqTarget = sqTarget ?? 0;
      bqTarget = bqTarget ?? 0;
      matchTarget = matchTarget ?? 0;
      arTarget = arTarget ?? 0;
    }

    const sections: PaperSection[] = [];
    let secCounter = 1;

    // 1. MCQ Section (ক-বিভাগ)
    if (mcqTarget > 0) {
      const pool = getPoolForPredicate((q) => normalizeCategoryType(q.category_type) === 'mcq', mcqTarget);
      const mcqQs = pickRandom(pool, mcqTarget);
      if (mcqQs.length > 0) {
        const marks = mcqQs.reduce((acc, q) => acc + (q.default_marks || 1), 0);
        sections.push({
          id: 'sec-' + Date.now() + '-1',
          category_type: 'mcq',
          title: `ক-বিভাগ: ${toBnNum(secCounter++)}। সঠিক উত্তরটি বেছে নিয়ে লেখো:`,
          layout: '2_col',
          numbering_style: 'bangla_letter',
          direction: 'ltr',
          dotted_lines: 0,
          marks_formula: `১ × ${toBnNum(mcqQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: mcqQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: q.category_type,
            options: q.options,
            answer_text: q.answer_text,
            marks: q.default_marks || 1,
          })),
        });
      }
    }

    // 2. Fill in the blanks
    if (fbTarget > 0) {
      const pool = getPoolForPredicate((q) => normalizeCategoryType(q.category_type) === 'fill_in_the_blanks', fbTarget);
      const fbQs = pickRandom(pool, fbTarget);
      if (fbQs.length > 0) {
        const marks = fbQs.reduce((acc, q) => acc + (q.default_marks || 1), 0);
        sections.push({
          id: 'sec-' + Date.now() + '-2',
          category_type: 'fill_in_the_blanks',
          title: `${toBnNum(secCounter++)}। উপযুক্ত শব্দ বসিয়ে শূন্যস্থান পূরণ করো:`,
          layout: '1_col',
          numbering_style: 'bangla_letter',
          direction: 'ltr',
          dotted_lines: 0,
          marks_formula: `১ × ${toBnNum(fbQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: fbQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: q.category_type,
            answer_text: q.answer_text,
            marks: q.default_marks || 1,
          })),
        });
      }
    }

    // 3. Matching Table
    if (matchTarget > 0) {
      const pool = getPoolForPredicate((q) => normalizeCategoryType(q.category_type) === 'matching', matchTarget);
      const matchQs = pickRandom(pool, matchTarget);
      if (matchQs.length > 0) {
        const marks = matchQs.reduce((acc, q) => acc + (q.default_marks || 4), 0);
        sections.push({
          id: 'sec-' + Date.now() + '-3',
          category_type: 'matching',
          title: `${toBnNum(secCounter++)}। বাম পাশের অংশের সাথে ডান পাশের অংশ মিল করো:`,
          layout: '1_col',
          numbering_style: 'bangla_number',
          direction: 'ltr',
          dotted_lines: 0,
          marks_formula: `৪ × ${toBnNum(matchQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: matchQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: 'matching',
            left_items: q.left_items || ['কলাম ১', 'কলাম ২', 'কলাম ৩', 'কলাম ৪'],
            right_items: q.right_items || ['মিল ১', 'মিল ২', 'মিল ৩', 'মিল ৪'],
            marks: q.default_marks || 4,
          })),
        });
      }
    }

    // 4. Short Questions (খ-বিভাগ)
    if (sqTarget > 0) {
      const isShortLike = (q: QBQuestion) => {
        const norm = normalizeCategoryType(q.category_type);
        return norm === 'short_question' || norm === 'one_word' || norm === 'word_meaning' || norm === 'true_false';
      };
      const pool = getPoolForPredicate(isShortLike, sqTarget);
      const sqQs = pickRandom(pool, sqTarget);
      if (sqQs.length > 0) {
        const marks = sqQs.length * 2;
        sections.push({
          id: 'sec-' + Date.now() + '-4',
          category_type: 'short_question',
          title: `খ-বিভাগ: ${toBnNum(secCounter++)}। সংক্ষেপে উত্তর দাও:`,
          layout: '1_col',
          numbering_style: 'bangla_letter',
          direction: 'ltr',
          dotted_lines: 0,
          marks_formula: `২ × ${toBnNum(sqQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: sqQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: q.category_type,
            answer_text: q.answer_text,
            marks: 2,
          })),
        });
      }
    }

    // 5. Broad Questions
    if (bqTarget > 0) {
      const pool = getPoolForPredicate((q) => normalizeCategoryType(q.category_type) === 'broad_question', bqTarget);
      const bqQs = pickRandom(pool, bqTarget);
      if (bqQs.length > 0) {
        const marks = bqQs.length * 5;
        sections.push({
          id: 'sec-' + Date.now() + '-5',
          category_type: 'broad_question',
          title: `${toBnNum(secCounter++)}। নিচের প্রশ্নগুলোর বিস্তারিত উত্তর লেখো:`,
          layout: '1_col',
          numbering_style: 'bangla_number',
          direction: 'ltr',
          dotted_lines: 0,
          marks_formula: `৫ × ${toBnNum(bqQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: bqQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: q.category_type,
            answer_text: q.answer_text,
            marks: 5,
          })),
        });
      }
    }

    // 6. Arabic Writing (if requested)
    if (arTarget > 0) {
      const pool = getPoolForPredicate((q) => normalizeCategoryType(q.category_type) === 'arabic_writing', arTarget);
      const arQs = pickRandom(pool, arTarget);
      if (arQs.length > 0) {
        const marks = arQs.length * 5;
        sections.push({
          id: 'sec-' + Date.now() + '-6',
          category_type: 'arabic_writing',
          title: `${toBnNum(secCounter++)}। আরবি হরফ, ইবারত ও আয়াত সুন্দর হস্তাক্ষরে লেখো:`,
          layout: '1_col',
          numbering_style: 'arabic_number',
          direction: 'rtl',
          dotted_lines: 2,
          marks_formula: `৫ × ${toBnNum(arQs.length)} = ${toBnNum(marks)}`,
          total_marks: marks,
          questions: arQs.map((q) => ({
            id: 'q-' + Math.random().toString(36).substring(2, 9),
            original_id: q.id,
            question_text: q.question_text,
            category_type: q.category_type,
            answer_text: q.answer_text,
            marks: 5,
          })),
        });
      }
    }

    return sections;
  },

  /**
   * Alias for autoGenerateExam
   */
  async generateAutoPaper(criteria: {
    bookId: string;
    chapterIds?: string[];
    mcqCount?: number;
    fillBlankCount?: number;
    shortCount?: number;
    broadCount?: number;
    matchingCount?: number;
    arabicCount?: number;
    targetMarks?: number;
  }): Promise<PaperSection[]> {
    return this.autoGenerateExam(criteria);
  },
};

export const QuestionBankService = questionBankService;

export const BOARD_SHORT_NAMES: Array<{ match: string; shortBn: string; shortEn: string }> = [
  { match: 'ঢাকা', shortBn: 'ঢা. বো.', shortEn: 'D.B.' },
  { match: 'রাজশাহী', shortBn: 'রা. বো.', shortEn: 'R.B.' },
  { match: 'চট্টগ্রাম', shortBn: 'চ. বো.', shortEn: 'Ctg.B.' },
  { match: 'কুমিল্লা', shortBn: 'কু. বো.', shortEn: 'C.B.' },
  { match: 'যশোর', shortBn: 'য. বো.', shortEn: 'J.B.' },
  { match: 'সিলেট', shortBn: 'সি. বো.', shortEn: 'S.B.' },
  { match: 'দিনাজপুর', shortBn: 'দি. বো.', shortEn: 'Din.B.' },
  { match: 'বরিশাল', shortBn: 'ব. বো.', shortEn: 'B.B.' },
  { match: 'ময়মনসিংহ', shortBn: 'ম. বো.', shortEn: 'M.B.' },
  { match: 'ময়মনসিংহ', shortBn: 'ম. বো.', shortEn: 'M.B.' },
  { match: 'মাদ্রাসা', shortBn: 'মা. বো.', shortEn: 'Mad.B.' },
  { match: 'রাজউক', shortBn: 'রাজউক', shortEn: 'RAJUK' },
  { match: 'ভিকারুননিসা', shortBn: 'ভি. নূ.', shortEn: 'VNSC' },
  { match: 'আইডিয়াল', shortBn: 'আইডিয়াল', shortEn: 'Ideal' },
  { match: 'আইডিয়াল', shortBn: 'আইডিয়াল', shortEn: 'Ideal' },
  { match: 'নটর ডেম', shortBn: 'এনডিসি', shortEn: 'NDC' },
];

export function formatQuestionSourceTag(
  q: { source_type?: string; source_name?: string; exam_year?: number | string },
  lang: string = 'bn'
): string {
  const isBn = lang !== 'en';
  const yrRaw = q.exam_year ? String(q.exam_year).trim() : '';
  const shortYr = yrRaw.length >= 2 ? yrRaw.slice(-2) : yrRaw;
  const yrLabel = shortYr ? ` '${isBn ? toBnNum(shortYr) : shortYr}` : '';

  if (q.source_type === 'custom') {
    return isBn ? `[নিজস্ব${yrLabel}]` : `[Custom${yrLabel}]`;
  }
  const srcName = (q.source_name || '').trim();
  if (srcName) {
    const matched = BOARD_SHORT_NAMES.find((item) => srcName.includes(item.match));
    const display = matched
      ? isBn
        ? matched.shortBn
        : matched.shortEn
      : srcName.length > 14
      ? srcName.slice(0, 14)
      : srcName;
    return `[${display}${yrLabel}]`;
  }
  if (q.source_type === 'textbook') {
    return isBn ? '[পাঠ্যবই]' : '[Textbook]';
  }
  if (yrLabel) return `[${yrLabel.trim()}]`;
  return '';
}

export const toBnNum = (n: number | string): string => {
  return String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
};

export const toArabicNum = (n: number | string): string => {
  return String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
};

export const getNumberingLabel = (
  idx: number,
  style: PaperSection['numbering_style']
): string => {
  const banglaLetters = ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ', 'ছ', 'জ', 'ঝ', 'ঞ', 'ট', 'ঠ', 'ড', 'ঢ', 'ণ', 'ত', 'থ', 'দ', 'ধ', 'ন'];
  const englishLetters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p'];

  switch (style) {
    case 'bangla_letter':
      return (banglaLetters[idx] || `(${toBnNum(idx + 1)})`) + ')';
    case 'bangla_number':
      return `${toBnNum(idx + 1)}।`;
    case 'english_number':
      return `${idx + 1}.`;
    case 'english_letter':
      return `(${englishLetters[idx] || idx + 1})`;
    case 'arabic_number':
      return `${toArabicNum(idx + 1)} -`;
    case 'bullet':
      return '•';
    case 'none':
      return '';
    default:
      return `${toBnNum(idx + 1)}।`;
  }
};
