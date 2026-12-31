import React, { useMemo, useState } from 'react';
import { Printer, X, Check } from 'lucide-react';
import type { Institution, Language } from '../../types';
import type { PaperSection, PaperConfig } from '../../services/questionBankTypes';
import { toBnNum } from '../../services/questionBankService';

interface OmrSheetModalProps {
  open: boolean;
  onClose: () => void;
  madrasah?: Institution | null;
  paperConfig: PaperConfig;
  sections: PaperSection[];
  lang: Language;
  isDark?: boolean;
}

const QUESTION_COUNT_PRESETS = [20, 25, 30, 40, 50, 100];
const ROLL_DIGIT_OPTIONS = [4, 5, 6];

function extractAnswerBubbleIndex(
  answerText?: string,
  options?: string[],
  labelStyle: 'bn' | 'en' = 'bn'
): number {
  if (!answerText) return -1;
  const clean = String(answerText).trim();
  if (!clean) return -1;

  const bnMap: Record<string, number> = { ক: 0, খ: 1, গ: 2, ঘ: 3, '১': 0, '২': 1, '৩': 2, '৪': 3 };
  const enMap: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };

  const firstChar = clean.replace(/[()[\].:\s]/g, '').charAt(0);
  if (firstChar in bnMap) return bnMap[firstChar];
  if (firstChar.toLowerCase() in enMap) return enMap[firstChar.toLowerCase()];

  // Match answer text directly against option strings
  if (options && options.length > 0) {
    const idx = options.findIndex(
      (opt) => opt.trim().toLowerCase() === clean.toLowerCase()
    );
    if (idx >= 0 && idx < 4) return idx;
  }

  // Fallback check if labelStyle matches substring
  const letters = labelStyle === 'bn' ? ['ক', 'খ', 'গ', 'ঘ'] : ['A', 'B', 'C', 'D'];
  for (let i = 0; i < letters.length; i += 1) {
    if (clean.includes(`(${letters[i]})`)) return i;
  }
  return -1;
}

export const OmrSheetModal: React.FC<OmrSheetModalProps> = ({
  open,
  onClose,
  madrasah,
  paperConfig,
  sections,
  lang,
  isDark = false,
}) => {
  const isBn = lang !== 'en';

  // Extract MCQ items from the active paper in order
  const paperMcqs = useMemo(() => {
    const list: Array<{ answer_text?: string; options?: string[] }> = [];
    sections.forEach((sec) => {
      sec.questions.forEach((q) => {
        if (
          q.question_format === 'mcq' ||
          (q.options && q.options.length >= 2)
        ) {
          list.push({ answer_text: q.answer_text, options: q.options });
        }
      });
    });
    return list;
  }, [sections]);

  const initialCount = useMemo(() => {
    const n = paperMcqs.length;
    if (n <= 20) return 20;
    if (n <= 25) return 25;
    if (n <= 30) return 30;
    if (n <= 40) return 40;
    if (n <= 50) return 50;
    return 100;
  }, [paperMcqs.length]);

  const [totalMcq, setTotalMcq] = useState<number>(initialCount);
  const [rollDigits, setRollDigits] = useState<number>(5);
  const [setStyle, setSetStyle] = useState<'bn' | 'en'>('bn');
  const [isAnswerKeyMode, setIsAnswerKeyMode] = useState<boolean>(false);
  const [showLogo, setShowLogo] = useState<boolean>(Boolean(madrasah?.logo_url));

  if (!open) return null;

  const locNum = (n: number | string) => (setStyle === 'bn' ? toBnNum(n) : String(n));
  const bubbleLetters = setStyle === 'bn' ? ['ক', 'খ', 'গ', 'ঘ'] : ['A', 'B', 'C', 'D'];
  const columnsCount = totalMcq <= 30 ? 2 : 4;
  const rowsPerCol = Math.ceil(totalMcq / columnsCount);

  const activeSetChar =
    paperConfig.question_set && paperConfig.question_set !== 'none'
      ? paperConfig.question_set
      : '';

  const mappedSetIndex = (() => {
    if (!activeSetChar) return -1;
    const map: Record<string, number> = { ক: 0, খ: 1, গ: 2, ঘ: 3 };
    return map[activeSetChar] ?? -1;
  })();

  const handlePrintOmr = () => {
    const sheetEl = document.getElementById('qbOmrPrintSheet');
    if (!sheetEl) return;
    // Clone print-only approach using a hidden iframe so the host app layout is untouched
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    doc.open();
    doc.write(`<!DOCTYPE html>
<html lang="${isBn ? 'bn' : 'en'}">
<head>
<meta charset="utf-8" />
<title>OMR Sheet - ${paperConfig.subject_name || 'Exam'}</title>
<link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  @page { size: A4 portrait; margin: 6mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; font-family: 'Hind Siliguri', sans-serif; }
  .omr-page { width: 198mm; min-height: 284mm; margin: 0 auto; position: relative; padding: 8mm 9mm; background: #fff; border: 1.5px solid #000; }
  .fiducial { position: absolute; width: 16px; height: 16px; background: #000; }
  .fid-tl { top: 4mm; left: 4mm; }
  .fid-tr { top: 4mm; right: 4mm; }
  .fid-bl { bottom: 4mm; left: 4mm; }
  .fid-br { bottom: 4mm; right: 4mm; }
</style>
</head>
<body>${sheetEl.outerHTML}</body>
</html>`);
    doc.close();
    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1200);
      }, 250);
    };
  };

  const uiSurface = isDark
    ? 'bg-slate-900 border-slate-700 text-slate-100'
    : 'bg-white border-gray-200 text-gray-900';
  const uiCard = isDark
    ? 'bg-slate-800/80 border-slate-700'
    : 'bg-gray-50 border-gray-200';
  const uiMuted = isDark ? 'text-slate-400' : 'text-gray-500';

  return (
    <div
      className="no-print fixed inset-0 z-[230] bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-5xl max-h-[92dvh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${uiSurface}`}
        style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
      >
        {/* Header */}
        <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${isDark ? 'border-slate-800' : 'border-gray-200'}`}>
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate">
              {isBn ? 'প্রিন্ট-রেডি A4 OMR উত্তরপত্র' : 'Print-Ready A4 OMR Answer Sheet'}
            </h3>
            <p className={`text-[11px] truncate ${uiMuted}`}>
              {isBn
                ? '৪ কোণে ফিদুশিয়াল মার্কারসহ খাঁটি সাদা-কালো ভেক্টর OMR শিট'
                : 'Crisp B&W vector OMR sheet with 4-corner fiducial alignment markers'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintOmr}
              className="h-8 px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Printer size={14} />
              <span>{isBn ? 'PDF / প্রিন্ট OMR' : 'Print / PDF OMR'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-md ${isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-500'}`}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body: Left Controls + Right Pure White Preview */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Controls Panel */}
          <div className={`w-full md:w-[270px] shrink-0 p-4 border-b md:border-b-0 md:border-r overflow-y-auto space-y-4 ${isDark ? 'border-slate-800' : 'border-gray-200'}`}>
            <div>
              <label className="text-[11px] font-bold block mb-1.5">
                {isBn ? 'মোট MCQ প্রশ্ন সংখ্যা' : 'Total MCQ Questions'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {QUESTION_COUNT_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setTotalMcq(n)}
                    className={`h-8 rounded-lg text-xs font-bold border transition-colors ${
                      totalMcq === n
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                        : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {isBn ? toBnNum(n) : n}
                  </button>
                ))}
              </div>
              {paperMcqs.length > 0 && (
                <p className={`text-[10.5px] mt-1 ${uiMuted}`}>
                  {isBn
                    ? `প্রশ্নপত্রে ${toBnNum(paperMcqs.length)}টি MCQ পাওয়া গেছে`
                    : `${paperMcqs.length} MCQs found on active paper`}
                </p>
              )}
            </div>

            <div>
              <label className="text-[11px] font-bold block mb-1.5">
                {isBn ? 'রোল নম্বরের ঘর (ডিজিট)' : 'Roll Number Digits'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {ROLL_DIGIT_OPTIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setRollDigits(d)}
                    className={`h-8 rounded-lg text-xs font-bold border transition-colors ${
                      rollDigits === d
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                        : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {isBn ? `${toBnNum(d)} ঘর` : `${d} digits`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold block mb-1.5">
                {isBn ? 'বাবল / সেট কোডের ভাষা' : 'Bubble & Set Labels'}
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSetStyle('bn')}
                  className={`h-8 rounded-lg text-xs font-bold border ${
                    setStyle === 'bn'
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200'
                      : 'bg-white border-gray-300 text-gray-700'
                  }`}
                >
                  ক / খ / গ / ঘ
                </button>
                <button
                  type="button"
                  onClick={() => setSetStyle('en')}
                  className={`h-8 rounded-lg text-xs font-bold border ${
                    setStyle === 'en'
                      ? 'bg-[#0F766E] text-white border-[#0F766E]'
                      : isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200'
                      : 'bg-white border-gray-300 text-gray-700'
                  }`}
                >
                  A / B / C / D
                </button>
              </div>
            </div>

            <label className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border cursor-pointer ${uiCard}`}>
              <div className="min-w-0">
                <div className="text-xs font-bold">
                  {isBn ? 'মাস্টার উত্তরপত্র (Answer Key)' : 'Master Answer Key OMR'}
                </div>
                <div className={`text-[10.5px] leading-snug ${uiMuted}`}>
                  {isBn
                    ? 'সঠিক উত্তরের বৃত্ত কালো করে দেখাবে'
                    : 'Fills exact correct bubbles automatically'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={isAnswerKeyMode}
                onChange={(e) => setIsAnswerKeyMode(e.target.checked)}
                className="w-4 h-4 accent-[#0F766E] shrink-0"
              />
            </label>

            {madrasah?.logo_url && (
              <label className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border cursor-pointer ${uiCard}`}>
                <span className="text-xs font-bold">
                  {isBn ? 'প্রতিষ্ঠানের লোগো দেখান' : 'Show Institution Logo'}
                </span>
                <input
                  type="checkbox"
                  checked={showLogo}
                  onChange={(e) => setShowLogo(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E] shrink-0"
                />
              </label>
            )}

            <div className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${isDark ? 'bg-teal-950/40 border-teal-800 text-teal-200' : 'bg-teal-50 border-teal-200 text-teal-900'}`}>
              <Check size={14} className="shrink-0 mt-0.5" />
              <span>
                {isBn
                  ? `বর্তমান লেআউট: ${toBnNum(columnsCount)} কলাম × ${toBnNum(rowsPerCol)} সারি (${toBnNum(totalMcq)} প্রশ্ন)`
                  : `Layout: ${columnsCount} columns × ${rowsPerCol} rows (${totalMcq} items)`}
              </span>
            </div>
          </div>

          {/* Live Pure White A4 OMR Preview */}
          <div className={`flex-1 min-h-0 overflow-auto p-3 sm:p-5 flex justify-center ${isDark ? 'bg-slate-950' : 'bg-gray-100'}`}>
            <div
              id="qbOmrPrintSheet"
              className="omr-page bg-white text-black shadow-lg relative shrink-0"
              style={{
                width: '748px',
                minHeight: '1050px',
                padding: '28px 34px',
                border: '1.5px solid #000',
                fontFamily: "'Hind Siliguri', sans-serif",
              }}
            >
              {/* 4 Corner Solid Black Fiducial Alignment Markers */}
              <div className="fiducial fid-tl" style={{ position: 'absolute', top: '10px', left: '10px', width: '16px', height: '16px', background: '#000' }} />
              <div className="fiducial fid-tr" style={{ position: 'absolute', top: '10px', right: '10px', width: '16px', height: '16px', background: '#000' }} />
              <div className="fiducial fid-bl" style={{ position: 'absolute', bottom: '10px', left: '10px', width: '16px', height: '16px', background: '#000' }} />
              <div className="fiducial fid-br" style={{ position: 'absolute', bottom: '10px', right: '10px', width: '16px', height: '16px', background: '#000' }} />

              {/* Institution Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '2px solid #000', paddingBottom: '8px', marginBottom: '10px' }}>
                {showLogo && madrasah?.logo_url ? (
                  <img
                    src={madrasah.logo_url}
                    crossOrigin="anonymous"
                    alt=""
                    style={{ width: '48px', height: '48px', objectFit: 'contain' }}
                  />
                ) : (
                  <div style={{ width: '48px' }} />
                )}
                <div style={{ flex: 1, textAlign: 'center' }}>
                  <div style={{ fontSize: '18px', fontWeight: 700, lineHeight: 1.2 }}>
                    {paperConfig.madrasah_name}
                  </div>
                  <div style={{ fontSize: '12px', marginTop: '2px' }}>
                    {paperConfig.exam_title} — {paperConfig.class_name} | {paperConfig.subject_name}
                    {paperConfig.subject_code ? ` (${paperConfig.subject_code})` : ''}
                  </div>
                  <div style={{ display: 'inline-block', marginTop: '4px', padding: '1px 12px', border: '1.5px solid #000', fontSize: '11.5px', fontWeight: 700, letterSpacing: '0.5px', background: isAnswerKeyMode ? '#000' : '#fff', color: isAnswerKeyMode ? '#fff' : '#000' }}>
                    {isAnswerKeyMode
                      ? isBn
                        ? 'OMR মাস্টার উত্তরপত্র (ANSWER KEY)'
                        : 'OMR MASTER ANSWER KEY'
                      : isBn
                      ? 'বহুনির্বাচনী উত্তরপত্র (OMR SHEET)'
                      : 'MULTIPLE CHOICE ANSWER SHEET (OMR)'}
                  </div>
                </div>
                <div style={{ width: '48px', textAlign: 'right', fontSize: '10px', fontWeight: 700 }}>
                  {paperConfig.exam_date || ''}
                </div>
              </div>

              {/* Instructions + Student Info Row */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '10px' }}>
                {/* Roll Bubble Grid */}
                <div style={{ border: '1.5px solid #000', padding: '6px 8px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, textAlign: 'center', marginBottom: '4px' }}>
                    {setStyle === 'bn' ? 'রোল নম্বর' : 'ROLL NUMBER'}
                  </div>
                  {/* Write-in Boxes */}
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '4px', marginBottom: '5px' }}>
                    {Array.from({ length: rollDigits }).map((_, ci) => (
                      <div key={ci} style={{ width: '20px', height: '20px', border: '1px solid #000' }} />
                    ))}
                  </div>
                  {/* Digit Bubbles 0-9 */}
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {Array.from({ length: rollDigits }).map((_, ci) => (
                      <div key={ci} style={{ display: 'flex', flexDirection: 'column', gap: '2.5px', alignItems: 'center' }}>
                        {Array.from({ length: 10 }).map((__, digit) => (
                          <div
                            key={digit}
                            style={{
                              width: '16px',
                              height: '16px',
                              borderRadius: '9999px',
                              border: '1px solid #000',
                              fontSize: '9px',
                              fontWeight: 700,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              lineHeight: 1,
                            }}
                          >
                            {locNum(digit)}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Set Code + Student Details + Instructions */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    {/* Set Code Bubbles */}
                    <div style={{ border: '1.5px solid #000', padding: '6px 10px', textAlign: 'center' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, marginBottom: '5px' }}>
                        {setStyle === 'bn' ? 'সেট কোড' : 'SET CODE'}
                      </div>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                        {bubbleLetters.map((lbl, idx) => {
                          const filled = isAnswerKeyMode && mappedSetIndex === idx;
                          return (
                            <div
                              key={lbl}
                              style={{
                                width: '20px',
                                height: '20px',
                                borderRadius: '9999px',
                                border: '1.2px solid #000',
                                background: filled ? '#000' : '#fff',
                                color: filled ? '#fff' : '#000',
                                fontSize: '10px',
                                fontWeight: 700,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              {lbl}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Subject Code Box */}
                    <div style={{ flex: 1, border: '1.5px solid #000', padding: '6px 10px', fontSize: '11px' }}>
                      <div style={{ marginBottom: '4px' }}>
                        <strong>{isBn ? 'বিষয়:' : 'Subject:'}</strong> {paperConfig.subject_name}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span><strong>{isBn ? 'সময়:' : 'Time:'}</strong> {paperConfig.time_duration}</span>
                        <span><strong>{isBn ? 'পূর্ণমান:' : 'Marks:'}</strong> {locNum(totalMcq)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Student Info Fill-in Box */}
                  <div style={{ border: '1.5px solid #000', padding: '8px 10px', fontSize: '11.5px', lineHeight: 2.1 }}>
                    <div><strong>{isBn ? 'শিক্ষার্থীর নাম:' : 'Student Name:'}</strong> ________________________________________</div>
                    <div>
                      <strong>{isBn ? 'শ্রেণি ও শাখা:' : 'Class & Section:'}</strong> _________________ &nbsp;&nbsp;
                      <strong>{isBn ? 'তারিখ:' : 'Date:'}</strong> {paperConfig.exam_date || '____________'}
                    </div>
                  </div>

                  {/* Instructions */}
                  <div style={{ border: '1px solid #000', padding: '6px 10px', fontSize: '10px', lineHeight: 1.5 }}>
                    <strong>{isBn ? 'নির্দেশনা:' : 'Instructions:'}</strong>{' '}
                    {isBn
                      ? 'সঠিক উত্তরের বৃত্তটি কালো বলপয়েন্ট কলম দিয়ে সম্পূর্ণভাবে ভরাট করুন। একটি প্রশ্নের একাধিক বৃত্ত ভরাট করবেন না।'
                      : 'Fill the circle completely with a black ballpoint pen. Do not darken more than one circle per question.'}
                  </div>
                </div>
              </div>

              {/* Main MCQ Answer Bubble Grid */}
              <div style={{ border: '1.5px solid #000', padding: '10px 8px', marginBottom: '12px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: '4px', marginBottom: '8px' }}>
                  {isBn ? 'উত্তরপত্র (সঠিক বৃত্তটি সম্পূর্ণ ভরাট করুন)' : 'ANSWER GRID (DARKEN THE CORRECT CIRCLE)'}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${columnsCount}, minmax(0, 1fr))`,
                    gap: columnsCount === 2 ? '24px' : '10px',
                  }}
                >
                  {Array.from({ length: columnsCount }).map((_, colIdx) => {
                    const start = colIdx * rowsPerCol;
                    const end = Math.min(totalMcq, start + rowsPerCol);
                    return (
                      <div
                        key={colIdx}
                        style={{
                          borderRight: colIdx < columnsCount - 1 ? '1px dashed #666' : 'none',
                          paddingRight: colIdx < columnsCount - 1 ? (columnsCount === 2 ? '16px' : '6px') : 0,
                        }}
                      >
                        {Array.from({ length: Math.max(0, end - start) }).map((__, rIdx) => {
                          const qNumber = start + rIdx + 1;
                          const mcq = paperMcqs[qNumber - 1];
                          const correctIdx = isAnswerKeyMode
                            ? extractAnswerBubbleIndex(mcq?.answer_text, mcq?.options, setStyle)
                            : -1;
                          return (
                            <div
                              key={qNumber}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: columnsCount === 2 ? 'space-between' : 'flex-start',
                                gap: columnsCount === 2 ? '8px' : '5px',
                                padding: '2.5px 0',
                                borderBottom: '0.5px dotted #ccc',
                              }}
                            >
                              <span style={{ width: '24px', textAlign: 'right', fontSize: '10.5px', fontWeight: 700, paddingRight: '4px' }}>
                                {locNum(qNumber)}.
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: columnsCount === 2 ? '10px' : '5px' }}>
                                {bubbleLetters.map((lbl, bi) => {
                                  const isFilled = correctIdx === bi;
                                  return (
                                    <span
                                      key={lbl}
                                      style={{
                                        width: columnsCount === 2 ? '20px' : '17px',
                                        height: columnsCount === 2 ? '20px' : '17px',
                                        borderRadius: '9999px',
                                        border: '1.2px solid #000',
                                        background: isFilled ? '#000' : '#fff',
                                        color: isFilled ? '#fff' : '#000',
                                        fontSize: columnsCount === 2 ? '10px' : '9px',
                                        fontWeight: 700,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        lineHeight: 1,
                                      }}
                                    >
                                      {lbl}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Signatures Footer */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: '26px', marginTop: 'auto', fontSize: '11px', fontWeight: 700 }}>
                <div style={{ borderTop: '1px solid #000', width: '190px', textAlign: 'center', paddingTop: '4px' }}>
                  {isBn ? 'পরীক্ষার্থীর স্বাক্ষর' : "Student's Signature"}
                </div>
                <div style={{ borderTop: '1px solid #000', width: '190px', textAlign: 'center', paddingTop: '4px' }}>
                  {isBn ? 'পরিদর্শকের স্বাক্ষর ও তারিখ' : "Invigilator's Signature & Date"}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OmrSheetModal;
