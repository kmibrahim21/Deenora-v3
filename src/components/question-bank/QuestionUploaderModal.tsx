import React, { useState, useEffect, useMemo } from 'react';
import { X, Upload, Plus, FileJson, Loader2, CheckCircle2, AlertCircle, Download } from 'lucide-react';
import type { Language } from '../../types';
import type {
  QBBook,
  QBChapter,
  CQSubQuestion,
  QBQuestion,
} from '../../services/questionBankTypes';
import {
  QuestionBankService,
  getSupportedBoards,
  doesBoardMatch,
  toBnNum,
} from '../../services/questionBankService';

interface QuestionUploaderModalProps {
  open: boolean;
  onClose: () => void;
  books: QBBook[];
  initialBookId?: string;
  initialBoardId?: string;
  institutionId?: string;
  isSuperAdmin: boolean;
  lang: Language;
  isDark?: boolean;
  onUploaded: (bookId: string, count: number) => void;
}

const SAMPLE_JSON_TEMPLATE = [
  {
    question_format: 'mcq',
    category_type: 'সঠিক উত্তরটি খাতায় লেখো (MCQ)',
    question_text: 'বাংলাদেশের জাতীয় ফুল কোনটি?',
    options: ['শাপলা', 'গোলাপ', 'বেলি', 'জবা'],
    answer_text: 'ক',
    default_marks: 1,
    cognitive_level: 'knowledge',
    mcq_subtype: 'simple',
    source_type: 'board',
    source_name: 'ঢাকা বোর্ড',
    exam_year: 2025,
    difficulty: 'easy',
  },
  {
    question_format: 'cq',
    category_type: 'সৃজনশীল প্রশ্ন (CQ)',
    cq_stem: 'রহিম একজন কৃষক। সে তার জমিতে আধুনিক পদ্ধতিতে ধান চাষ করে ভালো ফলন পেয়েছে।',
    question_text: 'উদ্দীপকটি পড়ে নিচের প্রশ্নগুলোর উত্তর দাও:',
    cq_sub_questions: [
      { label: 'ক', text: 'আধুনিক কৃষি কাকে বলে?', marks: 1 },
      { label: 'খ', text: 'উন্নত বীজ ব্যবহারের গুরুত্ব ব্যাখ্যা করো।', marks: 2 },
      { label: 'গ', text: 'রহিমের সাফল্যের কারণ আলোচনা করো।', marks: 3 },
      { label: 'ঘ', text: 'দেশের অর্থনীতিতে আধুনিক কৃষির ভূমিকা মূল্যায়ন করো।', marks: 4 },
    ],
    default_marks: 10,
    cognitive_level: 'higher_order',
    source_type: 'top_school',
    source_name: 'রাজউক উত্তরা মডেল কলেজ',
    exam_year: 2025,
    difficulty: 'medium',
  },
];

export const QuestionUploaderModal: React.FC<QuestionUploaderModalProps> = ({
  open,
  onClose,
  books,
  initialBookId,
  initialBoardId,
  institutionId,
  isSuperAdmin,
  lang,
  isDark = false,
  onUploaded,
}) => {
  const isBn = lang !== 'en';
  const [tab, setTab] = useState<'single' | 'bulk'>('single');

  const boardOptions = useMemo(
    () => getSupportedBoards(lang).filter((b) => b.id !== 'all'),
    [lang]
  );

  const [selectedBoard, setSelectedBoard] = useState<string>(initialBoardId || 'nctb');
  const [selectedBookId, setSelectedBookId] = useState<string>(initialBookId || '');
  const [chapters, setChapters] = useState<QBChapter[]>([]);
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');

  // Single question fields
  const [format, setFormat] = useState<'mcq' | 'cq' | 'short' | 'written'>('mcq');
  const [sourceType, setSourceType] = useState<'textbook' | 'board' | 'top_school' | 'custom'>(
    isSuperAdmin ? 'board' : 'custom'
  );
  const [sourceName, setSourceName] = useState<string>('');
  const [examYear, setExamYear] = useState<string>('2025');
  const [cognitiveLevel, setCognitiveLevel] = useState<string>('knowledge');
  const [mcqSubtype, setMcqSubtype] = useState<string>('simple');
  const [difficulty, setDifficulty] = useState<string>('medium');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [questionText, setQuestionText] = useState<string>('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [answerText, setAnswerText] = useState<string>('');
  const [marks, setMarks] = useState<number>(1);
  const [cqStem, setCqStem] = useState<string>('');
  const [cqSubs, setCqSubs] = useState<CQSubQuestion[]>([
    { label: 'ক', text: '', marks: 1 },
    { label: 'খ', text: '', marks: 2 },
    { label: 'গ', text: '', marks: 3 },
    { label: 'ঘ', text: '', marks: 4 },
  ]);

  // Bulk JSON state
  const [bulkText, setBulkText] = useState<string>('');
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  // Submission status
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialBookId) {
      setSelectedBookId(initialBookId);
      const found = books.find((b) => b.id === initialBookId);
      if (found) setSelectedBoard(found.board);
    } else if (initialBoardId && initialBoardId !== 'all') {
      setSelectedBoard(initialBoardId);
    }
    setFeedback(null);
  }, [open, initialBookId, initialBoardId, books]);

  const filteredBooks = useMemo(() => {
    const matched = books.filter((b) => doesBoardMatch(b.board, selectedBoard));
    return matched.length > 0 ? matched : books;
  }, [books, selectedBoard]);

  useEffect(() => {
    if (!open || !selectedBookId) {
      setChapters([]);
      return;
    }
    let alive = true;
    QuestionBankService.getChapters(selectedBookId).then((chs) => {
      if (!alive) return;
      setChapters(chs);
      setSelectedChapterId(chs[0]?.id || '');
    });
    return () => {
      alive = false;
    };
  }, [open, selectedBookId]);

  // Parsed Bulk JSON Preview
  const parsedBulk = useMemo(() => {
    const raw = bulkText.trim();
    if (!raw) return { items: [] as any[], error: '' };
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return { items: [], error: isBn ? 'একটি JSON অ্যারে [...] দিন।' : 'Please provide a JSON array [...].' };
      }
      return { items: parsed, error: '' };
    } catch (e: any) {
      return { items: [], error: e?.message || 'Invalid JSON' };
    }
  }, [bulkText, isBn]);

  if (!open) return null;

  const handleDownloadSample = () => {
    const blob = new Blob([JSON.stringify(SAMPLE_JSON_TEMPLATE, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_qb_questions.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBulkText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleSaveSingle = async () => {
    setFeedback(null);
    if (!selectedBookId) {
      setFeedback({ type: 'err', msg: isBn ? 'একটি বই নির্বাচন করুন।' : 'Select a book first.' });
      return;
    }
    if (format === 'cq' && !cqStem.trim()) {
      setFeedback({ type: 'err', msg: isBn ? 'উদ্দীপক লিখুন।' : 'Please enter the CQ stem.' });
      return;
    }
    if (format !== 'cq' && !questionText.trim()) {
      setFeedback({ type: 'err', msg: isBn ? 'প্রশ্নের লেখা দিন।' : 'Please enter question text.' });
      return;
    }

    setSubmitting(true);
    const categoryLabel =
      format === 'mcq'
        ? 'সঠিক উত্তরটি খাতায় লেখো (MCQ)'
        : format === 'cq'
        ? 'সৃজনশীল প্রশ্ন (CQ)'
        : format === 'short'
        ? 'সংক্ষিপ্ত প্রশ্নগুলোর উত্তর দাও'
        : 'বর্ণনামূলক প্রশ্নগুলোর উত্তর দাও';

    const payload: Omit<QBQuestion, 'id'> = {
      book_id: selectedBookId,
      chapter_id: selectedChapterId || '',
      category_type: categoryLabel,
      question_text:
        format === 'cq'
          ? questionText.trim() || 'উদ্দীপকটি পড়ে নিচের প্রশ্নগুলোর উত্তর দাও:'
          : questionText.trim(),
      options: format === 'mcq' ? options.filter((o) => o.trim() !== '') : undefined,
      answer_text: answerText.trim() || undefined,
      default_marks:
        format === 'cq'
          ? cqSubs.reduce((sum, s) => sum + (Number(s.marks) || 0), 0) || 10
          : Number(marks) || 1,
      question_format: format,
      cq_stem: format === 'cq' ? cqStem.trim() : undefined,
      cq_sub_questions:
        format === 'cq' ? cqSubs.filter((s) => s.text.trim() !== '') : undefined,
      cognitive_level: cognitiveLevel,
      mcq_subtype: format === 'mcq' ? mcqSubtype : undefined,
      source_type: isSuperAdmin ? sourceType : 'custom',
      source_name: sourceName.trim() || undefined,
      exam_year: examYear ? Number(examYear) : undefined,
      difficulty,
      image_url: imageUrl.trim() || undefined,
      institution_id: isSuperAdmin
        ? sourceType === 'custom'
          ? institutionId || null
          : null
        : institutionId || null,
    };

    const res = await QuestionBankService.insertQuestion(payload);
    setSubmitting(false);
    if (!res.success) {
      setFeedback({ type: 'err', msg: res.error || (isBn ? 'সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save.') });
      return;
    }

    setFeedback({ type: 'ok', msg: isBn ? 'প্রশ্ন সফলভাবে যুক্ত হয়েছে!' : 'Question saved!' });
    setQuestionText('');
    setOptions(['', '', '', '']);
    setAnswerText('');
    setCqStem('');
    setCqSubs([
      { label: 'ক', text: '', marks: 1 },
      { label: 'খ', text: '', marks: 2 },
      { label: 'গ', text: '', marks: 3 },
      { label: 'ঘ', text: '', marks: 4 },
    ]);
    onUploaded(selectedBookId, 1);
  };

  const handleBulkSubmit = async () => {
    setFeedback(null);
    if (!selectedBookId) {
      setFeedback({ type: 'err', msg: isBn ? 'একটি বই নির্বাচন করুন।' : 'Select a book first.' });
      return;
    }
    if (parsedBulk.error || parsedBulk.items.length === 0) {
      setFeedback({
        type: 'err',
        msg: parsedBulk.error || (isBn ? 'সঠিক JSON অ্যারে দিন।' : 'Provide valid JSON items.'),
      });
      return;
    }

    const rows: Array<Omit<QBQuestion, 'id'>> = parsedBulk.items.map((item: any) => ({
      book_id: item.book_id || selectedBookId,
      chapter_id: item.chapter_id || selectedChapterId || '',
      category_type:
        item.category_type ||
        (item.question_format === 'cq'
          ? 'সৃজনশীল প্রশ্ন (CQ)'
          : item.question_format === 'mcq'
          ? 'সঠিক উত্তরটি খাতায় লেখো (MCQ)'
          : 'সংক্ষিপ্ত প্রশ্নগুলোর উত্তর দাও'),
      question_text: item.question_text || 'উদ্দীপকটি পড়ে নিচের প্রশ্নগুলোর উত্তর দাও:',
      options: Array.isArray(item.options) ? item.options : undefined,
      answer_text: item.answer_text || undefined,
      default_marks: Number(item.default_marks) || (item.question_format === 'cq' ? 10 : 1),
      question_format: item.question_format || (Array.isArray(item.options) ? 'mcq' : 'short'),
      cq_stem: item.cq_stem || undefined,
      cq_sub_questions: Array.isArray(item.cq_sub_questions) ? item.cq_sub_questions : undefined,
      cognitive_level: item.cognitive_level || undefined,
      mcq_subtype: item.mcq_subtype || undefined,
      source_type: isSuperAdmin ? item.source_type || sourceType : 'custom',
      source_name: item.source_name || sourceName.trim() || undefined,
      exam_year: item.exam_year || (examYear ? Number(examYear) : undefined),
      difficulty: item.difficulty || difficulty,
      image_url: item.image_url || undefined,
      institution_id: isSuperAdmin ? item.institution_id || null : institutionId || null,
    }));

    setSubmitting(true);
    setBulkProgress({ done: 0, total: rows.length });
    const res = await QuestionBankService.bulkInsertQuestions(rows, (done, total) =>
      setBulkProgress({ done, total })
    );
    setSubmitting(false);
    setBulkProgress(null);

    if (res.inserted > 0) {
      setFeedback({
        type: res.failed === 0 ? 'ok' : 'err',
        msg: isBn
          ? `${toBnNum(res.inserted)}টি প্রশ্ন যুক্ত হয়েছে${res.failed > 0 ? ` (${toBnNum(res.failed)}টি ব্যর্থ: ${res.error})` : '!'}`
          : `Inserted ${res.inserted} questions${res.failed > 0 ? ` (${res.failed} failed: ${res.error})` : '!'}`,
      });
      if (res.failed === 0) setBulkText('');
      onUploaded(selectedBookId, res.inserted);
    } else {
      setFeedback({ type: 'err', msg: res.error || (isBn ? 'আপলোড ব্যর্থ।' : 'Upload failed.') });
    }
  };

  const uiSurface = isDark
    ? 'bg-slate-900 border-slate-700 text-slate-100'
    : 'bg-white border-gray-200 text-gray-900';
  const uiInput = isDark
    ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-400 focus:border-teal-500 outline-none'
    : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-[#0F766E] outline-none';
  const uiMuted = isDark ? 'text-slate-400' : 'text-gray-500';

  return (
    <div
      className="no-print fixed inset-0 z-[235] bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl max-h-[92dvh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${uiSurface}`}
        style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
      >
        {/* Header */}
        <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${isDark ? 'border-slate-800' : 'border-gray-200'}`}>
          <div>
            <h3 className="text-sm font-bold">
              {isSuperAdmin
                ? isBn
                  ? 'প্রশ্ন যোগ / বাল্ক আপলোড (Super Admin)'
                  : 'Add / Bulk Upload Questions'
                : isBn
                ? 'নিজস্ব প্রশ্ন যোগ করুন'
                : 'Add Custom Question'}
            </h3>
            <p className={`text-[11px] ${uiMuted}`}>
              {isSuperAdmin
                ? isBn
                  ? 'MCQ, ৪-অংশ সৃজনশীল (CQ), বোর্ড প্রশ্ন ও শীর্ষ প্রতিষ্ঠানের প্রশ্ন সংরক্ষণ করুন'
                  : 'Insert MCQ, 4-part CQ, Board & Top School questions into qb_questions'
                : isBn
                ? 'এই প্রশ্নটি শুধুমাত্র আপনার প্রতিষ্ঠানের প্রশ্নপত্রে দেখা যাবে'
                : 'Visible only inside your institution'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-md ${isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-500'}`}
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className={`px-4 pt-2 border-b flex gap-2 shrink-0 ${isDark ? 'border-slate-800' : 'border-gray-200'}`}>
          <button
            type="button"
            onClick={() => setTab('single')}
            className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'single'
                ? 'border-[#0F766E] text-[#0F766E]'
                : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <Plus size={14} />
            <span>{isBn ? 'একক প্রশ্ন ফর্ম' : 'Single Question'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('bulk')}
            className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'bulk'
                ? 'border-[#0F766E] text-[#0F766E]'
                : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <FileJson size={14} />
            <span>{isBn ? 'বাল্ক JSON আপলোড' : 'Bulk JSON Upload'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
          {/* Common Book / Chapter Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'বোর্ড' : 'Board'}</label>
              <select
                value={selectedBoard}
                onChange={(e) => setSelectedBoard(e.target.value)}
                className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
              >
                {boardOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'বই' : 'Book'}</label>
              <select
                value={selectedBookId}
                onChange={(e) => setSelectedBookId(e.target.value)}
                className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
              >
                {filteredBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({b.class_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'অধ্যায়' : 'Chapter'}</label>
              <select
                value={selectedChapterId}
                onChange={(e) => setSelectedChapterId(e.target.value)}
                className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
              >
                {chapters.length === 0 ? (
                  <option value="">{isBn ? 'সাধারণ / কোনো অধ্যায় নেই' : 'General'}</option>
                ) : (
                  chapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {tab === 'single' ? (
            <div className="space-y-3">
              {/* Format & Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'ধরন' : 'Format'}</label>
                  <select
                    value={format}
                    onChange={(e) => {
                      const next = e.target.value as any;
                      setFormat(next);
                      setMarks(next === 'mcq' ? 1 : next === 'cq' ? 10 : next === 'short' ? 2 : 5);
                    }}
                    className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
                  >
                    <option value="mcq">MCQ</option>
                    <option value="cq">{isBn ? 'সৃজনশীল (CQ)' : '4-Part CQ'}</option>
                    <option value="short">{isBn ? 'সংক্ষিপ্ত' : 'Short'}</option>
                    <option value="written">{isBn ? 'লিখিত / বর্ণনামূলক' : 'Written'}</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'উৎসের ধরন' : 'Source Type'}</label>
                  <select
                    value={isSuperAdmin ? sourceType : 'custom'}
                    disabled={!isSuperAdmin}
                    onChange={(e) => setSourceType(e.target.value as any)}
                    className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
                  >
                    {isSuperAdmin && (
                      <>
                        <option value="textbook">{isBn ? 'পাঠ্যবই' : 'Textbook'}</option>
                        <option value="board">{isBn ? 'বোর্ড পরীক্ষা' : 'Board Exam'}</option>
                        <option value="top_school">{isBn ? 'শীর্ষ প্রতিষ্ঠান' : 'Top School'}</option>
                      </>
                    )}
                    <option value="custom">{isBn ? 'নিজস্ব প্রশ্ন' : 'Custom'}</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'দক্ষতার স্তর' : 'Cognitive'}</label>
                  <select
                    value={cognitiveLevel}
                    onChange={(e) => setCognitiveLevel(e.target.value)}
                    className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
                  >
                    <option value="knowledge">{isBn ? 'জ্ঞানমূলক' : 'Knowledge'}</option>
                    <option value="comprehension">{isBn ? 'অনুধাবন' : 'Comprehension'}</option>
                    <option value="application">{isBn ? 'প্রয়োগ' : 'Application'}</option>
                    <option value="higher_order">{isBn ? 'উচ্চতর দক্ষতা' : 'Higher Order'}</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'কঠিন্য' : 'Difficulty'}</label>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value)}
                    className={`w-full h-8 px-2 text-xs border rounded-lg ${uiInput}`}
                  >
                    <option value="easy">{isBn ? 'সহজ' : 'Easy'}</option>
                    <option value="medium">{isBn ? 'মধ্যম' : 'Medium'}</option>
                    <option value="hard">{isBn ? 'কঠিন' : 'Hard'}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'বোর্ড/প্রতিষ্ঠানের নাম' : 'Source Name'}</label>
                  <input
                    type="text"
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                    placeholder={isBn ? 'যেমন: ঢাকা বোর্ড / রাজউক' : 'e.g. Dhaka Board'}
                    className={`w-full h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                  />
                </div>
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'সাল' : 'Year'}</label>
                  <input
                    type="number"
                    value={examYear}
                    onChange={(e) => setExamYear(e.target.value)}
                    placeholder="2025"
                    className={`w-full h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                  />
                </div>
                <div>
                  <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'চিত্রের URL (ঐচ্ছিক)' : 'Diagram URL (Optional)'}</label>
                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://..."
                    className={`w-full h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                  />
                </div>
              </div>

              {format === 'cq' ? (
                <div className="space-y-2.5">
                  <div>
                    <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'উদ্দীপক (CQ Stem) *' : 'CQ Stem *'}</label>
                    <textarea
                      rows={3}
                      value={cqStem}
                      onChange={(e) => setCqStem(e.target.value)}
                      placeholder={isBn ? 'উদ্দীপক লিখুন...' : 'Write the creative question stem...'}
                      className={`w-full p-2.5 text-xs border rounded-lg ${uiInput}`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    {cqSubs.map((sq, idx) => (
                      <div key={sq.label} className="flex items-center gap-2">
                        <span className="w-6 text-xs font-bold text-center">{sq.label}.</span>
                        <input
                          type="text"
                          value={sq.text}
                          onChange={(e) =>
                            setCqSubs((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, text: e.target.value } : item))
                            )
                          }
                          placeholder={isBn ? `${sq.label} প্রশ্ন লিখুন...` : `Sub-question ${sq.label}`}
                          className={`flex-1 h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                        />
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={sq.marks}
                          onChange={(e) =>
                            setCqSubs((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, marks: Number(e.target.value) || 0 } : item
                              )
                            )
                          }
                          className={`w-14 h-8 px-2 text-xs text-center border rounded-lg ${uiInput}`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {format === 'mcq' && (
                    <div className="flex items-center gap-2">
                      <label className="text-[10.5px] font-bold">{isBn ? 'MCQ উপ-ধরন:' : 'MCQ Subtype:'}</label>
                      <select
                        value={mcqSubtype}
                        onChange={(e) => setMcqSubtype(e.target.value)}
                        className={`h-7 px-2 text-xs border rounded-lg ${uiInput}`}
                      >
                        <option value="simple">{isBn ? 'সাধারণ' : 'Simple'}</option>
                        <option value="multiple_completion">{isBn ? 'বহুপদী (i, ii, iii)' : 'Multiple Completion'}</option>
                        <option value="situation_based">{isBn ? 'অভিন্ন তথ্যভিত্তিক' : 'Situation Based'}</option>
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-[10.5px] font-bold block mb-1">{isBn ? 'প্রশ্নের লেখা *' : 'Question Text *'}</label>
                    <textarea
                      rows={3}
                      value={questionText}
                      onChange={(e) => setQuestionText(e.target.value)}
                      placeholder={
                        format === 'mcq' && mcqSubtype === 'multiple_completion'
                          ? 'প্রশ্ন...\ni. প্রথম তথ্য\nii. দ্বিতীয় তথ্য\niii. তৃতীয় তথ্য\nনিচের কোনটি সঠিক?'
                          : isBn
                          ? 'প্রশ্ন লিখুন...'
                          : 'Enter question...'
                      }
                      className={`w-full p-2.5 text-xs border rounded-lg ${uiInput}`}
                    />
                  </div>
                  {format === 'mcq' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {['ক', 'খ', 'গ', 'ঘ'].map((lbl, idx) => (
                        <input
                          key={lbl}
                          type="text"
                          value={options[idx] || ''}
                          onChange={(e) =>
                            setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                          }
                          placeholder={`(${lbl}) ${isBn ? 'অপশন লিখুন' : `Option ${idx + 1}`}`}
                          className={`h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                        />
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                      placeholder={isBn ? 'সঠিক উত্তর (যেমন: ক / খ / গ / ঘ)' : 'Correct Answer'}
                      className={`h-8 px-2.5 text-xs border rounded-lg ${uiInput}`}
                    />
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold whitespace-nowrap">{isBn ? 'নম্বর:' : 'Marks:'}</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={marks}
                        onChange={(e) => setMarks(Number(e.target.value) || 1)}
                        className={`w-20 h-8 px-2 text-xs border rounded-lg ${uiInput}`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: Bulk JSON Upload */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSample}
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                      isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-gray-50 border-gray-300 text-gray-800 hover:bg-gray-100'
                    }`}
                  >
                    <Download size={13} />
                    <span>{isBn ? 'নমুনা JSON ডাউনলোড' : 'Sample JSON'}</span>
                  </button>
                  <label
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-gray-50 border-gray-300 text-gray-800 hover:bg-gray-100'
                    }`}
                  >
                    <Upload size={13} />
                    <span>{isBn ? 'ফাইল আপলোড (.json)' : 'Upload .json'}</span>
                    <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
                  </label>
                </div>
                {parsedBulk.items.length > 0 && (
                  <span className="text-xs font-bold text-[#0F766E]">
                    {isBn
                      ? `যাচাইকৃত: ${toBnNum(parsedBulk.items.length)}টি প্রশ্ন`
                      : `Validated: ${parsedBulk.items.length} items`}
                  </span>
                )}
              </div>

              <textarea
                rows={8}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder='[ { "question_format": "mcq", "question_text": "...", "options": [...], "answer_text": "ক", "source_type": "board", "source_name": "ঢাকা বোর্ড", "exam_year": 2025 } ]'
                className={`w-full p-2.5 text-xs font-mono border rounded-lg ${uiInput}`}
              />

              {parsedBulk.error && (
                <div className="text-xs text-rose-500 flex items-center gap-1.5">
                  <AlertCircle size={14} />
                  <span>{parsedBulk.error}</span>
                </div>
              )}

              {bulkProgress && (
                <div className="text-xs font-semibold text-[#0F766E]">
                  {isBn
                    ? `আপলোড হচ্ছে: ${toBnNum(bulkProgress.done)} / ${toBnNum(bulkProgress.total)}...`
                    : `Uploading: ${bulkProgress.done} / ${bulkProgress.total}...`}
                </div>
              )}
            </div>
          )}

          {feedback && (
            <div
              className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-200'
              }`}
            >
              {feedback.type === 'ok' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
              <span>{feedback.msg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`px-4 py-3 border-t flex items-center justify-end gap-2 shrink-0 ${isDark ? 'border-slate-800' : 'border-gray-200'}`}>
          <button
            type="button"
            onClick={onClose}
            className={`h-9 px-4 rounded-lg border text-xs font-semibold ${
              isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {isBn ? 'বন্ধ করুন' : 'Close'}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={tab === 'single' ? handleSaveSingle : handleBulkSubmit}
            className="h-9 px-5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            <span>
              {tab === 'single'
                ? isBn
                  ? 'প্রশ্ন সংরক্ষণ করুন'
                  : 'Save Question'
                : isBn
                ? `আপলোড শুরু করুন (${toBnNum(parsedBulk.items.length)})`
                : `Upload (${parsedBulk.items.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default QuestionUploaderModal;
