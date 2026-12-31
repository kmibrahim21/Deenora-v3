import React from "react";
import { solaimanLipiBase64 } from "../../utils/fonts";
import { extractStudentExtraFields } from "../../utils/studentExtraFields";
import { resolvePassMark, getHighSchoolComponentFailureDetails, getCombinedComponentFailureDetails, resolveResultEngine } from "../../utils/resultCalculations";

interface ResultSheetProps {
  student: any;
  exam: any;
  marks: any[];
  madrasah: any;
  lang: "en" | "bn";
}

export const ResultSheetTemplate: React.FC<ResultSheetProps> = ({
  student,
  exam,
  marks,
  madrasah,
  lang,
}) => {
  const isBangla = lang === "bn";
  const config = React.useMemo(() => {
    let cfg = madrasah?.config_json || {};
    if (typeof cfg === "string") {
      try {
        cfg = JSON.parse(cfg);
      } catch (e) {
        cfg = {};
      }
    }
    return cfg;
  }, [madrasah?.config_json]);

  const resolvedEngine = React.useMemo(
    () => resolveResultEngine(exam, madrasah),
    [exam, madrasah]
  );
  const isBefaq = resolvedEngine.isBefaq;
  const hasAnyComponentMarks = marks.some(
    (m) =>
      (m.cq_marks !== undefined && m.cq_marks !== null && m.cq_marks !== '') ||
      (m.mcq_marks !== undefined && m.mcq_marks !== null && m.mcq_marks !== '') ||
      (m.practical_marks !== undefined && m.practical_marks !== null && m.practical_marks !== '') ||
      (m.ct_marks !== undefined && m.ct_marks !== null && m.ct_marks !== '')
  );
  const isHighSchool = !isBefaq && !(exam?.is_final_result && !hasAnyComponentMarks) && resolvedEngine.isHighSchool;
  const hasCtColumn = isHighSchool && marks.some(
    (m) =>
      Number(m.ct_full_marks) > 0 ||
      (m.ct_marks !== undefined && m.ct_marks !== null && m.ct_marks !== '')
  );
  const extraFields = extractStudentExtraFields(student);
  const resolvedFatherName = (extraFields.father_name || (student as any)?.father_name || "").trim() || "-";
  const resolvedMotherName = (student?.mother_name || "").trim() || "-";
  const resolvedSection =
    ((student as any)?.section || '').trim() ||
    (extraFields?.department || '').trim() ||
    ((student as any)?.department || '').trim();

  const toBnNum = (n: number | string) => isBangla ? String(n).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(n);

  const t = {
    marksheet: isBangla ? "একাডেমিক ট্রান্সক্রিপ্ট" : "ACADEMIC TRANSCRIPT",
    name: isBangla ? "শিক্ষার্থীর নাম" : "Student Name",
    fname: isBangla ? "পিতার নাম" : "Father Name",
    mname: isBangla ? "মাতার নাম" : "Mother Name",
    roll: isBangla ? "রোল নম্বর" : "Roll No",
    reg: isBangla ? "রেজিঃ নম্বর" : "Reg No",
    class: isBangla ? "শ্রেণি" : "Class",
    section: isBangla ? "শাখা" : "Section",
    group: isBangla ? "বিভাগ" : "Group",
    shift: isBangla ? "শিফট" : "Shift",
    dob: isBangla ? "জন্ম তারিখ" : "Date of Birth",
    session: isBangla ? "শিক্ষাবর্ষ" : "Session",
    exam: isBangla ? "পরীক্ষার নাম" : "Exam",
    sno: isBangla ? "ক্রমিক" : "SL",
    subject: isBangla ? "বিষয়ের নাম" : "Subject Name",
    code: isBangla ? "কোড" : "Code",
    fullMarks: isBangla ? "পূর্ণমান" : "Full Marks",
    passMarks: isBangla ? "পাস মার্ক" : "Pass Marks",
    obtainedMarks: isBangla ? "প্রাপ্ত নম্বর" : "Obtained",
    total: isBangla ? "মোট" : "Total",
    grade: isBangla ? "গ্রেড" : "Grade",
    gp: isBangla ? "পয়েন্ট" : "GPA",
    summary: isBangla ? "ফলাফল সংক্ষেপ" : "Result Summary",
    totalMarks: isBangla ? "মোট প্রাপ্ত নম্বর" : "Total Marks",
    avg: isBangla ? "গড় নম্বর" : "Average",
    gpa: "GPA",
    status: isBangla ? "অবস্থা" : "Status",
    passed: isBangla ? "উত্তীর্ণ" : "PASSED",
    failed: isBangla ? "অনুত্তীর্ণ" : "FAILED",
    rank: isBangla ? "মেধাক্রম" : "Merit Position",
    attendance: isBangla ? "উপস্থিতি" : "Attendance",
    issueDate: isBangla ? "ইস্যু তারিখ" : "Date of Issue",
    principalSign: isBangla ? "প্রতিষ্ঠান প্রধানের স্বাক্ষর" : "Head of Institution",
    controllerSign: isBangla ? "পরীক্ষা নিয়ন্ত্রক" : "Exam Controller",
    guardianSign: isBangla ? "অভিভাবকের স্বাক্ষর" : "Guardian Signature",
    eiin: isBangla ? "ইআইআইএন" : "EIIN",
    classHighest: isBangla ? "শ্রেণি সর্বোচ্চ" : "Highest",
  };

  const sessionYear = React.useMemo(() => {
    let yr = student.academic_year || exam?.academic_year || String(new Date().getFullYear());
    if (yr === '2025-2026' || yr === '২০২৫-২০২৬') {
      yr = '2026';
    } else if (typeof yr === 'string' && (yr.includes('2025-2026') || yr.includes('২০২৫-২০২৬'))) {
      yr = yr.replace(/2025-2026/g, '2026').replace(/২০২৫-২০২৬/g, '২০২৬');
    }
    return yr;
  }, [student.academic_year, exam?.academic_year]);

  const hasAnyMark = marks.some(m => m.marks_obtained !== undefined && m.marks_obtained !== null && m.marks_obtained !== '');

  const optTotalMode = (config?.optional_subject_total_mode) || 'include';

  const formatCleanNumber = (val: number): string => {
    if (!Number.isFinite(val)) return '0';
    const rounded = Math.round(val * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  };

  const formatMarkCell = (val: any, emptyFallback = '-'): string => {
    if (val === undefined || val === null || val === '' || val === '-') return emptyFallback;
    if (typeof val === 'number') return formatCleanNumber(val);
    const trimmed = String(val).trim();
    if (!trimmed || trimmed === '-') return emptyFallback;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return formatCleanNumber(parsed);
    }
    return trimmed;
  };

  const hasExplicitTotalObtained =
    student.explicit_total_obtained !== undefined &&
    student.explicit_total_obtained !== null &&
    String(student.explicit_total_obtained).trim() !== '';
  const hasExplicitTotalFull =
    student.explicit_total_full !== undefined &&
    student.explicit_total_full !== null &&
    String(student.explicit_total_full).trim() !== '';

  const totalObtained = hasAnyMark
    ? hasExplicitTotalObtained
      ? formatCleanNumber(Number(student.explicit_total_obtained) || 0)
      : formatCleanNumber(
          marks
            .filter(m => optTotalMode !== 'exclude' || !m.is_optional)
            .reduce((sum, m) => sum + Number(m.marks_obtained || 0), 0)
        )
    : '';
  const totalFull = hasExplicitTotalFull
    ? formatCleanNumber(Number(student.explicit_total_full) || 0)
    : formatCleanNumber(
        marks
          .filter(m => optTotalMode !== 'exclude' || !m.is_optional)
          .reduce((sum, m) => sum + Number(m.full_marks ?? m.total_marks ?? 100), 0)
      );
  
  const hasExplicitStudentGpa = student.gpa !== undefined && student.gpa !== null && String(student.gpa).trim() !== '';
  const formatExplicitGpa = (raw: any): string => {
    const str = String(raw).trim();
    if (str.includes('%')) return str;
    const normalized = str.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    const num = parseFloat(normalized.replace(/[^0-9.-]/g, ''));
    return isNaN(num) ? str : num.toFixed(2);
  };
  const isFallbackFailGrade = (raw: any): boolean => {
    const val = String(raw ?? "").trim();
    const norm = val.toLowerCase();
    return val === "F" || val === "রাসিব" || val === "রাসেব" || val === "ফেল" || norm === "f" || norm === "rasib" || norm === "fail" || norm === "failed";
  };
  const mainMarksForFallback = marks.filter(m => !m.is_optional);
  const optionalBonusForFallback = marks
    .filter(m => m.is_optional)
    .reduce((sum, m) => sum + Math.max(0, Number(m.grade_point || 0) - 2), 0);
  const averageGpa = hasAnyMark ? (
    hasExplicitStudentGpa
      ? formatExplicitGpa(student.gpa)
      : isBefaq
        ? `${formatCleanNumber(Number(totalFull) > 0 ? (Number(totalObtained) / Number(totalFull)) * 100 : 0)}%`
        : mainMarksForFallback.length > 0
          ? mainMarksForFallback.some(m => isFallbackFailGrade(m.grade))
            ? '0.00'
            : Math.min(
                5.0,
                (mainMarksForFallback.reduce((sum, m) => sum + Number(m.grade_point || 0), 0) + optionalBonusForFallback) / mainMarksForFallback.length
              ).toFixed(2)
          : marks.length > 0
            ? marks.some(m => isFallbackFailGrade(m.grade)) ? '0.00' : (marks.reduce((sum, m) => sum + Number(m.grade_point || 0), 0) / marks.length).toFixed(2)
            : '0.00'
  ) : '';

  const localizeGradeLabel = React.useCallback((raw: any): string => {
    const val = String(raw ?? "").trim();
    if (!val || val === "-") return val || "-";
    const norm = val.replace(/\s+/g, " ").toLowerCase();

    if (val === "মুমতায" || val === "মুমতাজ" || val === "মমতাজ" || norm === "mumtaz") {
      return isBangla ? "মুমতায" : "Mumtaz";
    }
    if (
      val === "জাইয়্যেদ জিদ্দান" ||
      val === "জায়্যিদ জিদ্দান" ||
      val === "জায়্যিদ জিদ্দান" ||
      val === "জা. জিদ্দান" ||
      norm === "jayyid jiddan" ||
      norm === "jayyid-jiddan"
    ) {
      return isBangla ? "জায়্যিদ জিদ্দান" : "Jayyid Jiddan";
    }
    if (val === "জাইয়্যেদ" || val === "জায়্যিদ" || val === "জায়্যিদ" || norm === "jayyid") {
      return isBangla ? "জায়্যিদ" : "Jayyid";
    }
    if (val === "মাকবুল" || val === "মকবুল" || norm === "maqbul" || norm === "makbul") {
      return isBangla ? "মাকবুল" : "Maqbul";
    }
    if (
      val === "রাসিব" ||
      val === "রাসেব" ||
      val === "ফেল" ||
      norm === "rasib" ||
      norm === "fail" ||
      norm === "failed"
    ) {
      return isBangla ? "রাসিব" : "Rasib";
    }
    return val;
  }, [isBangla]);

  const isFailGrade = (raw: any): boolean => {
    const val = String(raw ?? "").trim();
    const norm = val.toLowerCase();
    return (
      val === "F" ||
      val === "রাসিব" ||
      val === "রাসেব" ||
      val === "ফেল" ||
      norm === "f" ||
      norm === "rasib" ||
      norm === "fail" ||
      norm === "failed"
    );
  };

  const hasExplicitStudentGrade = student.grade !== undefined && student.grade !== null && String(student.grade).trim() !== '';
  const rawFinalGrade = hasAnyMark ? (
    hasExplicitStudentGrade
      ? String(student.grade).trim()
      : Number(averageGpa) >= 5.0 ? 'A+' : Number(averageGpa) >= 4.0 ? 'A' : Number(averageGpa) >= 3.5 ? 'A-' : Number(averageGpa) >= 3.0 ? 'B' : Number(averageGpa) >= 2.0 ? 'C' : Number(averageGpa) >= 1.0 ? 'D' : 'F'
  ) : '';

  const finalGrade = rawFinalGrade ? localizeGradeLabel(rawFinalGrade) : '';

  const isPassed = hasAnyMark && !isFailGrade(rawFinalGrade);

  const formattedAttendance = React.useMemo(() => {
    const att = student.attendance;
    if (!att || att === 'N/A' || att === 'null' || att === 'undefined') {
      return 'N/A';
    }
    return String(att);
  }, [student.attendance]);

  const assessmentText = React.useMemo(() => {
    if (!hasAnyMark) return '-';
    const norm = String(rawFinalGrade || '').trim().toLowerCase();
    const isMumtaz = rawFinalGrade === 'A+' || rawFinalGrade === 'মুমতাজ' || rawFinalGrade === 'মুমতায' || rawFinalGrade === 'মমতাজ' || norm === 'mumtaz';
    const isJayyidJiddan = rawFinalGrade === 'A' || rawFinalGrade === 'জায়্যিদ জিদ্দান' || rawFinalGrade === 'জাইয়্যেদ জিদ্দান' || rawFinalGrade === 'জায়্যিদ জিদ্দান' || rawFinalGrade === 'জা. জিদ্দান' || norm === 'jayyid jiddan';
    const isJayyid = rawFinalGrade === 'জায়্যিদ' || rawFinalGrade === 'জাইয়্যেদ' || rawFinalGrade === 'জায়্যিদ' || norm === 'jayyid';
    const isMaqbul = rawFinalGrade === 'মকবুল' || rawFinalGrade === 'মাকবুল' || norm === 'maqbul' || norm === 'makbul';

    if (isBangla) {
      if (isMumtaz) return 'চমৎকার';
      if (isJayyidJiddan) return 'উত্তম';
      if (isJayyid) return 'সন্তোষজনক';
      if (isMaqbul) return 'সাধারণ';
      if (isPassed) return 'সন্তোষজনক';
      return 'প্রচেষ্টা প্রয়োজন';
    }
    if (isMumtaz) return 'Outstanding';
    if (isJayyidJiddan) return 'Very Good';
    if (isJayyid) return 'Good';
    if (isMaqbul) return 'Satisfactory';
    if (isPassed) return 'Satisfactory';
    return 'Needs Improvement';
  }, [isBangla, rawFinalGrade, isPassed, hasAnyMark]);

  return (
    <div 
      className="w-[794px] h-[1123px] bg-white p-0 m-0 font-marksheet-unified text-slate-900 relative overflow-hidden print-container shadow-2xl" 
      style={{ 
        boxSizing: 'border-box', 
        fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', 'Inter', 'SolaimanLipi', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        fontSynthesis: 'weight style'
      }}
    >
      
      {/* Premium Border Decor */}
      <div className="absolute inset-0 border-[10px] border-[#1E3A8A]/10 pointer-events-none"></div>
      <div className="absolute inset-[10px] border-[1px] border-[#1E3A8A] pointer-events-none"></div>
      <div className="absolute inset-[13px] border-[2px] border-[#1E3A8A] border-double pointer-events-none"></div>

      {/* Unified Bold-Capable Fonts & Print Styles (identical crisp bold typography for both Bangla & English) */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Noto+Sans+Bengali:wght@400;600;700;800&family=Inter:wght@400;600;700;800&display=swap');
        @font-face {
          font-family: 'SolaimanLipi';
          src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype');
          font-weight: 400;
          font-style: normal;
          font-display: swap;
        }
        .font-marksheet-unified, .font-marksheet-unified * {
          font-family: 'Hind Siliguri', 'Noto Sans Bengali', 'Inter', 'SolaimanLipi', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
          font-synthesis: weight style;
        }
        .font-marksheet-unified .font-bold,
        .font-marksheet-unified .font-extrabold,
        .font-marksheet-unified .font-black,
        .font-marksheet-unified th,
        .font-marksheet-unified strong {
          font-weight: 700 !important;
        }
        
        @media print {
          body { margin: 0; padding: 0; }
          .print-container { box-shadow: none !important; }
        }
      `}</style>

      {/* Watermark Logo */}
      <div className="absolute inset-0 flex items-center justify-center opacity-[0.03] pointer-events-none select-none">
        {madrasah.logo_url ? (
          <img src={madrasah.logo_url} className="w-1/2 object-contain grayscale" crossOrigin="anonymous" />
        ) : (
          <h1 className="text-8xl font-black uppercase text-[#1E3A8A] -rotate-45">{madrasah.name}</h1>
        )}
      </div>

      <div className="relative z-10 px-8 pt-7 pb-3 h-full flex flex-col justify-between">
        {/* Top Header & Student Info Area */}
        <div>
          {/* Header Section */}
          <div className="flex justify-between items-center border-b-2 border-double border-[#1E3A8A] pb-2 mb-2">
            {/* Institution Logo */}
            <div className="w-20 h-20 shrink-0 flex items-center justify-center border-2 border-slate-200 rounded-xl bg-slate-50 overflow-hidden shadow-sm">
              {madrasah.logo_url ? (
                <img src={madrasah.logo_url} className="max-w-full max-h-full object-contain" crossOrigin="anonymous" />
              ) : (
                <span className="text-3xl font-black text-[#1E3A8A]">{madrasah.name?.charAt(0)}</span>
              )}
            </div>

            {/* School Name & Transcript Title */}
            <div className="flex-1 text-center px-3 min-w-0">
              <h1 className="text-[21px] font-black text-[#1E3A8A] font-noto-serif leading-tight mb-1 uppercase drop-shadow-sm max-w-[520px] mx-auto break-words">
                {madrasah.name}
              </h1>
              <p className="text-[13px] font-bold text-slate-600 mb-1.5 leading-tight max-w-[520px] mx-auto">
                {madrasah.address}
              </p>
              {madrasah.institute_code && (
                <p className="text-[12px] font-black text-[#1E3A8A]/80 uppercase tracking-widest mb-1.5">
                  {t.eiin}: {madrasah.institute_code}
                </p>
              )}
              <div className={`inline-flex items-center justify-center h-9 px-6 border-2 border-[#1E3A8A] bg-blue-50/90 text-[#1E3A8A] rounded-full text-[15.5px] font-black uppercase ${isBangla ? 'tracking-normal min-w-[280px]' : 'tracking-wide'} shadow-sm text-center whitespace-nowrap`}>
                {t.marksheet}
              </div>
            </div>

            {/* Student Photo */}
            <div className="w-20 shrink-0 flex flex-col items-center">
              <div className="w-20 h-24 border-2 border-[#1E3A8A] bg-white overflow-hidden shadow-sm rounded-lg p-0.5">
                 <div className="w-full h-full bg-slate-50 overflow-hidden rounded-md border border-slate-100 flex items-center justify-center">
                  {((madrasah?.config_json?.modules?.student_photo === true) && student.photo_url) ? (
                    <img 
                      src={student.photo_url} 
                      className="w-full h-full object-cover" 
                      alt={student.student_name}
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-300 border border-dashed border-slate-200">
                      <svg className="w-10 h-10" fill="currentColor" viewBox="0 0 24 24"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>
                    </div>
                  )}
                 </div>
              </div>
              <p className="mt-1 text-[11px] font-black uppercase text-slate-700 tracking-wider leading-none">{isBangla ? 'রোল' : 'ROLL'}: {toBnNum(student.roll)}</p>
            </div>
          </div>

          {/* Student Information - Clean Non-Overlapping Grid */}
          <div className="bg-slate-50/90 px-3.5 py-2.5 rounded-xl border border-slate-200 mb-3 grid grid-cols-12 gap-x-3 text-[13.5px] shadow-sm">
            {/* First Column: Personal Info (col-span-5) */}
            <div className="space-y-1.5 border-r border-slate-200 pr-2.5 col-span-5">
              <div className="flex items-start">
                <span className="w-[96px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.name}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className={`flex-1 font-black text-[#1E3A8A] whitespace-normal break-words leading-snug min-w-0 ${(student.student_name || '').length > 26 ? 'text-[12.5px]' : (student.student_name || '').length > 20 ? 'text-[13.5px]' : 'text-[14.5px]'}`}>{student.student_name}</span>
              </div>
              <div className="flex items-start">
                <span className="w-[96px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.fname}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className={`flex-1 font-black text-slate-900 whitespace-normal break-words leading-snug min-w-0 ${(resolvedFatherName || '').length > 24 ? 'text-[12.5px]' : 'text-[13.5px]'}`}>{resolvedFatherName}</span>
              </div>
              <div className="flex items-start">
                <span className="w-[96px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.mname}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className={`flex-1 font-black text-slate-900 whitespace-normal break-words leading-snug min-w-0 ${(resolvedMotherName || '').length > 24 ? 'text-[12.5px]' : 'text-[13.5px]'}`}>{resolvedMotherName}</span>
              </div>
            </div>

            {/* Middle Column: Academic Info (col-span-4) */}
            <div className="space-y-1.5 border-r border-slate-200 pr-2.5 col-span-4">
              <div className="flex items-start">
                <span className="w-[78px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.class}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900 text-[14px] whitespace-normal break-words leading-snug min-w-0">{student.classes?.class_name || student.class_name || '-'}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[78px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.roll}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900 text-[14px]">{toBnNum(student.roll)}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[78px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.dob}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900 text-[14px]">{isBangla ? toBnNum(student.date_of_birth || '-') : (student.date_of_birth || '-')}</span>
              </div>
            </div>

            {/* Last Column: Other Info (col-span-3) */}
            <div className="space-y-1.5 pl-0.5 col-span-3">
              <div className="flex items-center">
                <span className="w-[66px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.session}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900 text-[14px]">{toBnNum(sessionYear)}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[66px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.reg}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900 text-[14px]">{toBnNum(student.registration_number || '-')}</span>
              </div>
              {resolvedSection && (
                <div className="flex items-start">
                  <span className="w-[66px] whitespace-nowrap text-slate-600 font-bold uppercase text-[11px] shrink-0 leading-tight">{t.section}</span>
                  <span className="text-slate-400 font-bold mx-1">:</span>
                  <span className="flex-1 font-black text-slate-900 text-[13.5px] whitespace-normal break-words leading-snug min-w-0">{resolvedSection}</span>
                </div>
              )}
            </div>
          </div>

          {/* Exam Title */}
          <div className="mb-2.5 text-center">
              <h4 className={`text-[18px] font-black text-[#1E3A8A] uppercase ${isBangla ? 'tracking-normal font-noto-serif' : 'tracking-wide font-sans'} italic leading-tight`}>
                  {exam.exam_name}
              </h4>
          </div>

          {/* Results Table Area */}
          <div className="mb-2">
            <table className="w-full border-collapse border-2 border-slate-800">
              <thead>
                <tr className="bg-[#1E3A8A] text-white text-[12px] font-black uppercase text-center leading-tight">
                  <th className="border border-slate-700 py-1.5 px-1 w-10">{t.sno}</th>
                  <th className="border border-slate-700 py-1.5 px-2.5 text-left">{t.subject}</th>
                  <th className="border border-slate-700 py-1.5 px-1 w-[68px]">{t.fullMarks}</th>
                  <th className="border border-slate-700 py-1.5 px-1 w-[68px]">{t.passMarks}</th>
                  <th className="border border-slate-700 py-1.5 px-1 w-[68px]">{t.classHighest}</th>
                  {isHighSchool && (
                    <>
                      <th className="border border-slate-700 py-1.5 px-1 w-[50px]">CQ</th>
                      <th className="border border-slate-700 py-1.5 px-1 w-[50px]">MCQ</th>
                      <th className="border border-slate-700 py-1.5 px-1 w-[50px]">Prac.</th>
                      {hasCtColumn && <th className="border border-slate-700 py-1.5 px-1 w-[46px]">CT</th>}
                    </>
                  )}
                  <th className="border border-slate-700 py-1.5 px-1 w-[72px] bg-blue-900">{t.obtainedMarks}</th>
                  <th className="border border-slate-700 py-1.5 px-1 w-[58px]">{t.grade}</th>
                  <th className="border border-slate-700 py-1.5 px-1 w-[58px]">{t.gp}</th>
                </tr>
              </thead>
              <tbody className="text-[14px]">
                {(() => {
                  const rows: any[] = [];
                  let rowCount = 1;

                  marks.forEach((m) => {
                    const hasValidId = m.id !== undefined && m.id !== null && String(m.id).trim() !== '';
                    const children = isHighSchool && hasValidId
                      ? marks.filter(child => child !== m && Boolean(child.pair_with_id) && String(child.pair_with_id) === String(m.id))
                      : [];
                    const isParent = children.length > 0;
                    const isChild = isHighSchool && Boolean(m.pair_with_id);
                    const rowFull = Math.round((Number(m.full_marks ?? m.total_marks ?? 100) || 100) * 100) / 100;
                    const rowPass = Math.round(resolvePassMark(m.pass_marks ?? m.passing_marks, rowFull) * 100) / 100;
                    const hasRowMark = m.marks_obtained !== undefined && m.marks_obtained !== null && m.marks_obtained !== '';
                    const rowCompFail = isHighSchool && !isParent && !isChild && hasRowMark
                      ? getHighSchoolComponentFailureDetails(m, {
                          cq: m.cq_marks,
                          mcq: m.mcq_marks,
                          practical: m.practical_marks,
                          ct: m.ct_marks
                        })
                      : { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };
                    const cqFailed = Boolean(m.cq_failed) || rowCompFail.cqFailed;
                    const mcqFailed = Boolean(m.mcq_failed) || rowCompFail.mcqFailed;
                    const prFailed = Boolean(m.practical_failed) || rowCompFail.practicalFailed;
                    const ctFailed = Boolean(m.ct_failed) || Boolean(rowCompFail.ctFailed);
                    const rowComponentFailed = cqFailed || mcqFailed || prFailed || ctFailed;

                    rows.push({
                      sl: rowCount++,
                      name: m.subject_name,
                      is_optional: m.is_optional,
                      cq: m.cq_marks,
                      mcq: m.mcq_marks,
                      pr: m.practical_marks,
                      ct: m.ct_marks,
                      cqFailed,
                      mcqFailed,
                      prFailed,
                      ctFailed,
                      full: rowFull,
                      pass: rowPass,
                      highest: m.class_highest || '-',
                      obtained: hasRowMark ? m.marks_obtained : '',
                      gp: isParent ? '-' : (rowComponentFailed ? '0.00' : (m.grade_point || '0.00')),
                      grade: isParent ? '-' : (rowComponentFailed ? 'F' : (m.grade || '-')),
                      isChild: isChild,
                      isParentRow: false
                    });

                    if (isParent && isHighSchool) {
                      let cCQ = Number(m.cq_marks || 0);
                      let cMCQ = Number(m.mcq_marks || 0);
                      let cPR = Number(m.practical_marks || 0);
                      let cCT = Number(m.ct_marks || 0);
                      let hasCombinedCt =
                        Number(m.ct_full_marks) > 0 ||
                        (m.ct_marks !== undefined && m.ct_marks !== null && m.ct_marks !== '');
                      let cFull = Number(m.full_marks || 100);
                      let cObtained = Number(m.marks_obtained || 0);

                      children.forEach(child => {
                          cCQ += Number(child.cq_marks || 0);
                          cMCQ += Number(child.mcq_marks || 0);
                          cPR += Number(child.practical_marks || 0);
                          cCT += Number(child.ct_marks || 0);
                          if (
                            Number(child.ct_full_marks) > 0 ||
                            (child.ct_marks !== undefined && child.ct_marks !== null && child.ct_marks !== '')
                          ) {
                            hasCombinedCt = true;
                          }
                          cFull += Number(child.full_marks || 100);
                          cObtained += Number(child.marks_obtained || 0);
                      });

                      cCQ = Math.round(cCQ * 100) / 100;
                      cMCQ = Math.round(cMCQ * 100) / 100;
                      cPR = Math.round(cPR * 100) / 100;
                      cCT = Math.round(cCT * 100) / 100;
                      cFull = Math.round(cFull * 100) / 100;
                      cObtained = Math.round(cObtained * 100) / 100;

                      const combinedCompFail = getCombinedComponentFailureDetails(
                        [m, ...children],
                        [
                          { cq: m.cq_marks, mcq: m.mcq_marks, practical: m.practical_marks, ct: m.ct_marks },
                          ...children.map(child => ({ cq: child.cq_marks, mcq: child.mcq_marks, practical: child.practical_marks, ct: child.ct_marks }))
                        ]
                      );

                      const combinedPassMark = Math.round(
                        [m, ...children].reduce((sum, pSub) => {
                          const pFull = Number(pSub.full_marks ?? pSub.total_marks) || 100;
                          return sum + resolvePassMark(pSub.pass_marks ?? pSub.passing_marks, pFull);
                        }, 0) * 100
                      ) / 100;
                      const cFailed = combinedCompFail.anyFailed || cObtained < combinedPassMark;

                      const pct = cFull > 0 ? (cObtained / cFull) * 100 : 0;
                      let cGrade = 'F';
                      let cGp = '0.00';
                      if (!cFailed) {
                          if (pct >= 80) { cGrade = 'A+'; cGp = '5.00'; }
                          else if (pct >= 70) { cGrade = 'A'; cGp = '4.00'; }
                          else if (pct >= 60) { cGrade = 'A-'; cGp = '3.50'; }
                          else if (pct >= 50) { cGrade = 'B'; cGp = '3.00'; }
                          else if (pct >= 40) { cGrade = 'C'; cGp = '2.00'; }
                          else if (pct >= 33) { cGrade = 'D'; cGp = '1.00'; }
                      }

                      rows.push({
                        sl: rowCount++,
                        name: `${m.subject_name.replace(/1st|2nd|Paper/gi, '').trim()} (Combined)`,
                        is_optional: m.is_optional,
                        cq: cCQ,
                        mcq: cMCQ,
                        pr: cPR,
                        ct: hasCombinedCt ? cCT : null,
                        cqFailed: combinedCompFail.cqFailed,
                        mcqFailed: combinedCompFail.mcqFailed,
                        prFailed: combinedCompFail.practicalFailed,
                        ctFailed: Boolean(combinedCompFail.ctFailed),
                        full: cFull,
                        pass: combinedPassMark,
                        highest: '-',
                        obtained: cObtained,
                        gp: cGp,
                        grade: cGrade,
                        isChild: false,
                        isParentRow: true
                      });
                    }
                  });

                  return rows.map((row, i) => {
                    const displayGrade = localizeGradeLabel(row.grade);
                    const rowFailed = isFailGrade(row.grade);
                    return (
                    <tr key={i} className={`${row.isParentRow ? "bg-blue-50/60 font-black" : (i % 2 === 0 ? "bg-white" : "bg-slate-50/50")}`}>
                      <td className="border border-slate-300 py-1 px-1 text-center font-bold text-slate-950 text-[13.5px]">{toBnNum(row.sl)}</td>
                      <td className={`border border-slate-300 py-1 px-2.5 font-bold text-slate-950 text-[14px] leading-normal ${row.isParentRow ? 'text-[#1E3A8A]' : ''}`}>
                        {row.name} {row.is_optional ? <span className="text-[11px] font-black text-blue-600 bg-blue-50 px-1 rounded-sm ml-1 uppercase leading-none border border-blue-200">{isBangla ? 'ঐচ্ছিক' : 'Optional'}</span> : ''}
                      </td>
                      <td className="border border-slate-300 py-1 px-1 text-center font-bold text-slate-950 text-[14.5px]">{toBnNum(formatMarkCell(row.full))}</td>
                      <td className="border border-slate-300 py-1 px-1 text-center font-bold text-slate-950 text-[14.5px]">{toBnNum(formatMarkCell(row.pass))}</td>
                      <td className="border border-slate-300 py-1 px-1 text-center font-bold text-slate-950 text-[14.5px]">{toBnNum(formatMarkCell(row.highest))}</td>
                      {isHighSchool && (
                        <>
                          <td className={`border border-slate-300 py-1 px-1 text-center text-[14.5px] ${row.cqFailed ? 'text-red-700 bg-red-50/80 font-black' : 'font-bold text-slate-950'}`}>{toBnNum(formatMarkCell(row.cq))}</td>
                          <td className={`border border-slate-300 py-1 px-1 text-center text-[14.5px] ${row.mcqFailed ? 'text-red-700 bg-red-50/80 font-black' : 'font-bold text-slate-950'}`}>{toBnNum(formatMarkCell(row.mcq))}</td>
                          <td className={`border border-slate-300 py-1 px-1 text-center text-[14.5px] ${row.prFailed ? 'text-red-700 bg-red-50/80 font-black' : 'font-bold text-slate-950'}`}>{toBnNum(formatMarkCell(row.pr))}</td>
                          {hasCtColumn && (
                            <td className={`border border-slate-300 py-1 px-1 text-center text-[14.5px] ${row.ctFailed ? 'text-red-700 bg-red-50/80 font-black' : 'font-bold text-slate-950'}`}>{toBnNum(formatMarkCell(row.ct))}</td>
                          )}
                        </>
                      )}
                      <td className="border border-slate-300 py-1 px-1 text-center font-black text-slate-950 bg-blue-50/40 text-[16px]">{row.obtained !== '' && row.obtained !== undefined && row.obtained !== null ? toBnNum(formatMarkCell(row.obtained, '')) : ''}</td>
                      <td className={`border border-slate-300 py-1 px-1 text-center font-black text-[15px] whitespace-nowrap ${rowFailed ? 'text-red-700 bg-red-50/50' : 'text-slate-950'}`}>{displayGrade}</td>
                      <td className={`border border-slate-300 py-1 px-1 text-center font-bold text-[15px] ${rowFailed ? 'text-red-700 bg-red-50/50' : 'text-slate-950'}`}>{toBnNum(row.gp)}</td>
                    </tr>
                    );
                  });
                })()}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 text-[13px] font-black border-t-2 border-slate-800">
                  <td colSpan={2} className="border border-slate-300 py-1 px-2.5 text-right uppercase tracking-wider text-[12.5px] text-slate-700">{t.totalMarks}:</td>
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[15px]">{toBnNum(totalFull)}</td>
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[15px]">-</td>
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[15px]">-</td>
                  {isHighSchool && (
                    <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[15px]" colSpan={hasCtColumn ? 4 : 3}>-</td>
                  )}
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[#1E3A8A] text-[17px] bg-blue-100/60">{toBnNum(totalObtained)}</td>
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[17px] bg-blue-100/60 text-[#1E3A8A]">{finalGrade}</td>
                  <td className="border border-slate-300 py-1 px-1 text-center font-bold text-[17px] bg-blue-100/60 text-[#1E3A8A]">{toBnNum(averageGpa)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Footer Area with Summary & Signatures - Always anchored at bottom */}
        <div className="mt-auto">
          {/* GPA, Merit & Summary Cards */}
          <div className="grid grid-cols-12 gap-3 mb-2.5">
            <div className="col-span-8 bg-slate-50/90 rounded-xl p-3 border border-slate-200/90 flex flex-col justify-between shadow-sm">
              <div className="flex justify-between items-center border-b border-slate-200 pb-2 mb-1.5">
                <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
                  <span className="text-xl">🏆</span>
                  <span className="text-[14.5px] font-black text-[#1E3A8A] uppercase whitespace-nowrap">
                    {t.rank}: <span className="text-[#1E3A8A] font-black text-[18px] ml-1">{hasAnyMark && student.merit_position && student.merit_position !== "null" && student.merit_position !== "-" ? toBnNum(student.merit_position) : '-'}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                  <span className={`text-xl ${hasAnyMark ? (isPassed ? 'text-emerald-600' : 'text-red-600') : 'text-slate-400'}`}>{hasAnyMark ? (isPassed ? '✓' : '✗') : '-'}</span>
                  <span className={`text-[15.5px] font-black ${hasAnyMark ? (isPassed ? 'text-emerald-700' : 'text-red-700') : 'text-slate-400'} uppercase whitespace-nowrap`}>{hasAnyMark ? (isPassed ? t.passed : t.failed) : '-'}</span>
                </div>
              </div>
              <div className="flex justify-between items-center text-[12.5px] font-bold text-slate-600 px-0.5 gap-3">
                <span className="whitespace-nowrap shrink-0">{t.attendance}: <strong className="text-slate-900 font-bold text-[14px] ml-1">{toBnNum(formattedAttendance)}</strong></span>
                <span className="whitespace-nowrap shrink-0">{isBangla ? 'মূল্যায়ন' : 'Evaluation'}: <strong className="text-[#1E3A8A] font-black text-[14px] ml-1">{assessmentText}</strong></span>
              </div>
            </div>

            <div className="col-span-4 bg-[#1E3A8A] text-white rounded-xl p-3 flex flex-col items-center justify-center text-center shadow-sm overflow-hidden">
              <p className="text-[12px] font-black uppercase tracking-wider text-blue-100 mb-1 whitespace-nowrap">{isBangla ? 'সর্বমোট ফলাফল' : 'Final Grade & GPA'}</p>
              <div className="flex flex-wrap items-baseline justify-center gap-x-1.5 gap-y-0.5 leading-tight">
                <h2 className={`${finalGrade.length > 9 ? 'text-[18px]' : finalGrade.length > 4 ? 'text-[23px]' : 'text-[34px]'} font-black text-white leading-none`}>{hasAnyMark ? finalGrade : '-'}</h2>
                {hasAnyMark && averageGpa ? <span className={`${finalGrade.length > 6 ? 'text-[14px]' : 'text-[19px]'} font-black text-blue-200 whitespace-nowrap`}>({toBnNum(averageGpa)})</span> : null}
              </div>
            </div>
          </div>

          {/* Smart Teacher Remarks & Guidance */}
          {(student.smart_remarks || student.teacher_remarks || student.remarks) && (
            <div className="mb-2 bg-gradient-to-r from-blue-50/80 via-indigo-50/40 to-blue-50/80 rounded-xl px-3.5 py-2 border border-blue-200/80 text-left shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-black text-[#1E3A8A] uppercase tracking-wider mb-1">
                <span className="flex items-center gap-1.5">
                  <span className="text-amber-500">✍️</span>
                  <span>{isBangla ? 'শ্রেণি শিক্ষকের মূল্যায়ন ও দিকনির্দেশনা:' : "Teacher's Evaluation & Progress Remark:"}</span>
                </span>
                <span className="text-[9.5px] font-mono text-blue-800/80 font-bold">Deenora Academic Evaluation</span>
              </div>
              <p className="text-[12px] leading-relaxed text-slate-800 font-medium italic bg-white/70 px-2.5 py-1.5 rounded-lg border border-blue-100/60">
                "{student.smart_remarks || student.teacher_remarks || student.remarks}"
              </p>
            </div>
          )}

          <div className="pt-2 pb-2 flex justify-between items-end gap-x-4">
            {/* Issue Date - Left Side */}
            <div className="w-36 shrink-0 border-l-4 border-[#1E3A8A]/30 pl-3 py-0.5">
                <p className="text-[11px] font-black text-slate-500 uppercase leading-none mb-1">{t.issueDate}</p>
                <p className="text-[14px] font-black text-[#1E3A8A]">{isBangla ? toBnNum(new Date().toLocaleDateString('en-GB')) : new Date().toLocaleDateString('en-GB')}</p>
            </div>

            {/* Signatures - Right Side */}
            <div className="flex-1 flex justify-end items-end gap-x-5">
              <div className="text-center w-36">
                <div className="mb-1 flex items-center justify-center" style={{ height: `${config.signature_height || 28}px` }}>
                    <span className="text-[12px] opacity-10 select-none uppercase font-black text-slate-400">Guardian</span>
                </div>
                <div className="border-t-[1.5px] border-slate-800 pt-1">
                  <p className="text-[11px] font-black uppercase tracking-normal text-slate-800 leading-tight">{t.guardianSign}</p>
                </div>
              </div>

              <div className="text-center w-36">
                <div className="mb-1 flex items-center justify-center" style={{ height: `${config.signature_height || 28}px` }}>
                    <span className="text-[12px] opacity-10 select-none uppercase font-black text-[#1E3A8A]">Academic</span>
                </div>
                <div className="border-t-[1.5px] border-[#1E3A8A] pt-1">
                  <p className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-normal leading-tight">{t.controllerSign}</p>
                </div>
              </div>

              <div className="text-center w-36 relative">
                <div className="mb-1 flex items-center justify-center relative" style={{ height: `${config.signature_height || 28}px` }}>
                  {config.signature_url ? (
                      <img src={config.signature_url} style={{ height: `${config.signature_height || 28}px` }} className="object-contain mix-blend-multiply" alt="Sig" crossOrigin="anonymous" />
                  ) : (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-20">
                          <div className="w-6 h-6 border border-slate-400 rounded-full flex items-center justify-center -rotate-12">
                              <span className="text-[4px] font-black uppercase">Sig</span>
                          </div>
                      </div>
                  )}
                </div>
                <div className="border-t-[1.5px] border-[#1E3A8A] pt-1">
                  <p className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-normal leading-tight">{t.principalSign}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Decorative Line */}
        <div className="absolute -bottom-1 left-0 right-0 h-1 bg-[#1E3A8A]/30 pointer-events-none"></div>
      </div>
    </div>
  );
};


