import React from "react";
import { solaimanLipiBase64 } from "../../utils/fonts";
import { extractStudentExtraFields } from "../../utils/studentExtraFields";

interface TermBreakdownEntry {
  examName: string;
  weight: number;
  rawMark: number | string;
  fullMarks: number;
  weightedMark: string | number;
}

interface DetailedFinalMarksheetProps {
  student: any;
  exam: any;
  marks: any[];
  madrasah: any;
  lang: "en" | "bn";
}

const normalizeKey = (val?: string | null): string =>
  String(val || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const formatCleanNumber = (val: number): string => {
  if (!Number.isFinite(val)) return "0";
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(/\.?0+$/, "");
};

const parseNumericValue = (raw: any): number | null => {
  if (raw === undefined || raw === null || raw === "" || raw === "-") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw)
    .trim()
    .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
    .replace(/[^0-9.-]/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
};

export const DetailedFinalMarksheetTemplate: React.FC<DetailedFinalMarksheetProps> = ({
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
      } catch {
        cfg = {};
      }
    }
    return cfg || {};
  }, [madrasah?.config_json]);

  const classEngine = exam?.class_id
    ? config?.class_result_engines?.[exam.class_id]
    : undefined;
  const isBefaq =
    exam?.result_engine === "befaq" ||
    exam?.is_befaq === true ||
    classEngine === "befaq" ||
    (!exam?.result_engine &&
      !classEngine &&
      (config?.result_engine === "befaq" || config?.result_system === "befaq"));

  const toBnNum = React.useCallback(
    (n: number | string | null | undefined): string => {
      if (n === null || n === undefined) return "";
      const s = String(n);
      return isBangla
        ? s.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)])
        : s;
    },
    [isBangla]
  );

  const formatMark = React.useCallback(
    (val: any, fallback = "-"): string => {
      if (val === undefined || val === null || val === "" || val === "-") return fallback;
      const num = parseNumericValue(val);
      if (num === null) return String(val).trim() || fallback;
      return toBnNum(formatCleanNumber(num));
    },
    [toBnNum]
  );

  const formatGpa = React.useCallback(
    (raw: any): string => {
      if (raw === undefined || raw === null || String(raw).trim() === "") return "-";
      const str = String(raw).trim();
      if (str.includes("%")) {
        const pctNum = parseNumericValue(str);
        return pctNum !== null ? `${toBnNum(formatCleanNumber(pctNum))}%` : toBnNum(str);
      }
      const num = parseNumericValue(str);
      return num !== null ? toBnNum(num.toFixed(2)) : toBnNum(str);
    },
    [toBnNum]
  );

  const localizeGradeLabel = React.useCallback(
    (raw: any): string => {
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
      if (
        val === "জাইয়্যেদ" ||
        val === "জায়্যিদ" ||
        val === "জায়্যিদ" ||
        norm === "jayyid"
      ) {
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
    },
    [isBangla]
  );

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

  // Lookup map for termBreakdown by normalized subject name
  const termBreakdownByNormKey = React.useMemo(() => {
    const map = new Map<string, TermBreakdownEntry[]>();
    const rawTb = student?.termBreakdown;
    if (rawTb && typeof rawTb === "object") {
      Object.entries(rawTb).forEach(([subName, arr]) => {
        if (Array.isArray(arr)) {
          map.set(normalizeKey(subName), arr as TermBreakdownEntry[]);
        }
      });
    }
    return map;
  }, [student?.termBreakdown]);

  const getSubjectTerms = React.useCallback(
    (subjectName: string): TermBreakdownEntry[] => {
      const direct = student?.termBreakdown?.[subjectName];
      if (Array.isArray(direct)) return direct;
      return termBreakdownByNormKey.get(normalizeKey(subjectName)) || [];
    },
    [student?.termBreakdown, termBreakdownByNormKey]
  );

  // Ordered unique constituent exams & weights
  const terms = React.useMemo(() => {
    const seen = new Map<string, { examName: string; weight: number }>();
    const rawTb = student?.termBreakdown;
    if (rawTb && typeof rawTb === "object") {
      Object.values(rawTb).forEach((entries: any) => {
        if (!Array.isArray(entries)) return;
        entries.forEach((tb: TermBreakdownEntry) => {
          const cleanName = String(tb?.examName || "").trim();
          if (!cleanName) return;
          const k = normalizeKey(cleanName);
          if (!seen.has(k)) {
            seen.set(k, {
              examName: cleanName,
              weight: Number(tb?.weight) || 0,
            });
          }
        });
      });
    }
    return Array.from(seen.values());
  }, [student?.termBreakdown]);

  const totalWeightPercent = React.useMemo(() => {
    const sum = terms.reduce((acc, tm) => acc + (Number(tm.weight) || 0), 0);
    return sum > 0 ? Math.round(sum * 100) / 100 : 100;
  }, [terms]);

  // Term-by-term total raw & weighted progress summary
  const termTotals = React.useMemo(() => {
    return terms.map((tm) => {
      const tKey = normalizeKey(tm.examName);
      let rawSum = 0;
      let fullSum = 0;
      let weightedSum = 0;
      let hasAnyRaw = false;

      marks.forEach((row) => {
        const subTerms = getSubjectTerms(row.subject_name);
        const match = subTerms.find((st) => normalizeKey(st.examName) === tKey);
        if (!match) return;
        const rNum = parseNumericValue(match.rawMark);
        const fNum = parseNumericValue(match.fullMarks);
        const wNum = parseNumericValue(match.weightedMark);
        if (rNum !== null) {
          rawSum += rNum;
          hasAnyRaw = true;
        }
        if (fNum !== null) {
          fullSum += fNum;
        }
        if (wNum !== null) {
          weightedSum += wNum;
        }
      });

      const pct = fullSum > 0 ? (rawSum / fullSum) * 100 : 0;
      return {
        ...tm,
        rawSum,
        fullSum,
        weightedSum,
        pct,
        hasAnyRaw,
      };
    });
  }, [terms, marks, getSubjectTerms]);

  // Grand Totals
  const optTotalMode = config?.optional_subject_total_mode || "include";
  const hasAnyMark = marks.some(
    (m) => m.marks_obtained !== undefined && m.marks_obtained !== null && m.marks_obtained !== ""
  );

  const hasExplicitTotalObtained =
    student?.explicit_total_obtained !== undefined &&
    student?.explicit_total_obtained !== null &&
    String(student.explicit_total_obtained).trim() !== "";
  const hasExplicitTotalFull =
    student?.explicit_total_full !== undefined &&
    student?.explicit_total_full !== null &&
    String(student.explicit_total_full).trim() !== "";

  const totalObtainedNum = hasExplicitTotalObtained
    ? parseNumericValue(student.explicit_total_obtained) ?? 0
    : marks
        .filter((m) => optTotalMode !== "exclude" || !m.is_optional)
        .reduce((sum, m) => sum + (parseNumericValue(m.marks_obtained) ?? 0), 0);

  const totalFullNum = hasExplicitTotalFull
    ? parseNumericValue(student.explicit_total_full) ?? 0
    : marks
        .filter((m) => optTotalMode !== "exclude" || !m.is_optional)
        .reduce(
          (sum, m) =>
            sum + (parseNumericValue(m.full_marks ?? m.total_marks) ?? 100),
          0
        );

  const averagePct =
    totalFullNum > 0
      ? Math.round((totalObtainedNum / totalFullNum) * 10000) / 100
      : 0;

  const hasExplicitStudentGpa =
    student?.gpa !== undefined &&
    student?.gpa !== null &&
    String(student.gpa).trim() !== "";
  const mainMarksForFallback = marks.filter((m) => !m.is_optional);
  const optionalBonusForFallback = marks
    .filter((m) => m.is_optional)
    .reduce((sum, m) => sum + Math.max(0, (parseNumericValue(m.grade_point) ?? 0) - 2), 0);
  const finalGpaDisplay = hasAnyMark
    ? hasExplicitStudentGpa
      ? formatGpa(student.gpa)
      : isBefaq
        ? `${toBnNum(formatCleanNumber(averagePct))}%`
        : mainMarksForFallback.length > 0
          ? mainMarksForFallback.some((m) => isFailGrade(m.grade))
            ? toBnNum("0.00")
            : toBnNum(
                Math.min(
                  5.0,
                  (mainMarksForFallback.reduce(
                    (sum, m) => sum + (parseNumericValue(m.grade_point) ?? 0),
                    0
                  ) +
                    optionalBonusForFallback) /
                    mainMarksForFallback.length
                ).toFixed(2)
              )
          : marks.some((m) => isFailGrade(m.grade))
            ? toBnNum("0.00")
            : toBnNum(
                (
                  marks.reduce((sum, m) => sum + (parseNumericValue(m.grade_point) ?? 0), 0) /
                  Math.max(1, marks.length)
                ).toFixed(2)
              )
    : "-";

  const rawFinalGrade = hasAnyMark
    ? student?.grade && String(student.grade).trim() !== ""
      ? String(student.grade).trim()
      : isBefaq
        ? averagePct >= 80
          ? "মুমতায"
          : averagePct >= 65
            ? "জায়্যিদ জিদ্দান"
            : averagePct >= 50
              ? "জায়্যিদ"
              : averagePct >= 35
                ? "মাকবুল"
                : "রাসিব"
        : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 5
          ? "A+"
          : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 4
            ? "A"
            : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 3.5
              ? "A-"
              : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 3
                ? "B"
                : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 2
                  ? "C"
                  : Number(parseNumericValue(finalGpaDisplay) ?? 0) >= 1
                    ? "D"
                    : "F"
    : "-";

  const finalGrade = hasAnyMark ? localizeGradeLabel(rawFinalGrade) : "-";
  const isPassed = hasAnyMark && !isFailGrade(rawFinalGrade);

  const extraFields = extractStudentExtraFields(student);
  const resolvedFatherName =
    (extraFields.father_name || (student as any)?.father_name || "").trim() || "-";
  const resolvedMotherName = (student?.mother_name || "").trim() || "-";
  const resolvedSection =
    ((student as any)?.section || '').trim() ||
    (extraFields?.department || '').trim() ||
    ((student as any)?.department || '').trim();

  const sessionYear = React.useMemo(() => {
    let yr =
      student?.academic_year ||
      exam?.academic_year ||
      String(new Date().getFullYear());
    if (yr === "2025-2026" || yr === "২০২৫-২০২৬") {
      yr = "2026";
    } else if (
      typeof yr === "string" &&
      (yr.includes("2025-2026") || yr.includes("২০২৫-২০২৬"))
    ) {
      yr = yr.replace(/2025-2026/g, "2026").replace(/২০২৫-২০২৬/g, "২০২৬");
    }
    return yr;
  }, [student?.academic_year, exam?.academic_year]);

  const formattedAttendance = React.useMemo(() => {
    const att = student?.attendance;
    if (!att || att === "N/A" || att === "null" || att === "undefined") {
      return "-";
    }
    return toBnNum(String(att));
  }, [student?.attendance, toBnNum]);

  const meritPositionVal =
    hasAnyMark &&
    student?.merit_position !== undefined &&
    student?.merit_position !== null &&
    String(student.merit_position).trim() !== "" &&
    String(student.merit_position).trim() !== "null" &&
    String(student.merit_position).trim() !== "-"
      ? toBnNum(student.merit_position)
      : "-";

  const regOrAdmNo =
    student?.registration_number ||
    student?.admission_no ||
    student?.admission_number ||
    "-";

  // Adaptive density so everything strictly fits ONE A4 page (1123px)
  const subjectCount = marks.length;
  const termCount = terms.length;
  const density: "normal" | "compact" | "ultra" =
    subjectCount >= 12 || (subjectCount >= 10 && termCount >= 4)
      ? "ultra"
      : subjectCount >= 9 || termCount >= 4
        ? "compact"
        : "normal";

  const pxClass = density === "ultra" ? "px-6" : "px-7";
  const ptClass = density === "ultra" ? "pt-4" : density === "compact" ? "pt-5" : "pt-6";
  const pbClass = density === "ultra" ? "pb-2.5" : "pb-3.5";
  const cellPy = density === "ultra" ? "py-[3px]" : density === "compact" ? "py-[4.5px]" : "py-[6px]";
  const baseCellText =
    density === "ultra"
      ? "text-[10.5px]"
      : density === "compact"
        ? "text-[11.5px]"
        : "text-[12.5px]";
  const primaryMarkText =
    density === "ultra"
      ? "text-[11.5px]"
      : density === "compact"
        ? "text-[12.5px]"
        : "text-[13.5px]";
  const subWeightText =
    density === "ultra"
      ? "text-[8.5px]"
      : density === "compact"
        ? "text-[9px]"
        : "text-[9.5px]";
  const headerText =
    density === "ultra"
      ? "text-[9.5px]"
      : density === "compact"
        ? "text-[10px]"
        : "text-[10.5px]";
  const sigHeight = Math.min(
    Number(config?.signature_height) || 28,
    density === "ultra" ? 24 : density === "compact" ? 28 : 34
  );

  const calculationFormulaText = React.useMemo(() => {
    if (terms.length === 0) return "";
    const parts = terms.map(
      (tm) => `${tm.examName} (${toBnNum(tm.weight)}%)`
    );
    if (isBangla) {
      return `চূড়ান্ত ফলাফল হিসাব পদ্ধতি: ${parts.join(" + ")} = চূড়ান্ত মোট (${toBnNum(totalWeightPercent)}%)`;
    }
    return `Final Result Formula: ${parts.join(" + ")} = Final Total (${totalWeightPercent}%)`;
  }, [terms, isBangla, toBnNum, totalWeightPercent]);

  const t = {
    transcriptTitle: isBangla
      ? "চূড়ান্ত একাডেমিক ট্রান্সক্রিপ্ট (বিস্তারিত মার্কশিট)"
      : "FINAL ACADEMIC TRANSCRIPT",
    name: isBangla ? "শিক্ষার্থীর নাম" : "Student Name",
    fname: isBangla ? "পিতার নাম" : "Father's Name",
    mname: isBangla ? "মাতার নাম" : "Mother's Name",
    class: isBangla ? "শ্রেণি" : "Class",
    roll: isBangla ? "রোল নম্বর" : "Roll No",
    reg: isBangla ? "রেজিঃ / ভর্তি নং" : "Reg / Adm No",
    session: isBangla ? "শিক্ষাবর্ষ" : "Session",
    rank: isBangla ? "মেধাক্রম" : "Merit Position",
    attendance: isBangla ? "উপস্থিতি" : "Attendance",
    sl: isBangla ? "ক্রম" : "SL",
    subject: isBangla ? "বিষয়ের নাম" : "Subject Name",
    full: isBangla ? "পূর্ণমান" : "Full",
    finalTotal: isBangla ? "সর্বমোট প্রাপ্ত" : "Final Total",
    grade: isBefaq ? (isBangla ? "বিভাগ" : "Division") : isBangla ? "গ্রেড" : "Grade",
    point: isBefaq ? (isBangla ? "শতকরা" : "%") : isBangla ? "পয়েন্ট" : "GPA",
    highest: isBangla ? "শ্রেণি সর্বোচ্চ" : "Highest",
    grandTotal: isBangla ? "সর্বমোট" : "Grand Total",
    avgPct: isBangla ? "গড় নম্বর (%)" : "Average %",
    status: isBangla ? "অবস্থা" : "Status",
    passed: isBefaq
      ? isBangla
        ? "উত্তীর্ণ (নাজিহ)"
        : "PASSED"
      : isBangla
        ? "উত্তীর্ণ"
        : "PASSED",
    failed: isBefaq
      ? isBangla
        ? "অনুত্তীর্ণ (রাসিব)"
        : "FAILED"
      : isBangla
        ? "অনুত্তীর্ণ"
        : "FAILED",
    issueDate: isBangla ? "ইস্যু তারিখ" : "Date of Issue",
    guardianSign: isBangla ? "অভিভাবকের স্বাক্ষর" : "Guardian Signature",
    controllerSign: isBangla ? "পরীক্ষা নিয়ন্ত্রক" : "Exam Controller",
    principalSign: isBangla ? "প্রতিষ্ঠান প্রধানের স্বাক্ষর" : "Head of Institution",
    eiin: isBangla ? "ইআইআইএন" : "EIIN",
    phone: isBangla ? "ফোন" : "Phone",
    optionalTag: isBangla ? "(ঐচ্ছিক)" : "(Optional)",
    progressTitle: isBangla
      ? "সারা বছরের পরীক্ষাভিত্তিক অগ্রগতি (Term-by-Term Progress)"
      : "Term-by-Term Academic Progress",
    remarksTitle: isBangla
      ? "শ্রেণি শিক্ষকের মূল্যায়ন ও দিকনির্দেশনা"
      : "Teacher's Evaluation & Remarks",
  };

  const showStudentPhoto =
    madrasah?.config_json?.modules?.student_photo === true ||
    config?.modules?.student_photo === true;

  const remarkText =
    student?.smart_remarks || student?.teacher_remarks || student?.remarks || "";

  return (
    <div
      className="w-[794px] h-[1123px] bg-white p-0 m-0 font-marksheet-unified text-slate-900 relative overflow-hidden print-container pdf-page-container shadow-2xl"
      style={{
        boxSizing: "border-box",
        fontFamily:
          "'Hind Siliguri', 'Noto Sans Bengali', 'Inter', 'SolaimanLipi', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        fontSynthesis: "weight style",
      }}
    >
      {/* Official Double Frame Border */}
      <div className="absolute inset-0 border-[10px] border-[#1E3A8A]/10 pointer-events-none" />
      <div className="absolute inset-[10px] border-[1px] border-[#1E3A8A] pointer-events-none" />
      <div className="absolute inset-[13px] border-[2px] border-[#1E3A8A] border-double pointer-events-none" />

      {/* Embedded Bengali + English Crisp Print Typography */}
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

      {/* Watermark */}
      <div className="absolute inset-0 flex items-center justify-center opacity-[0.03] pointer-events-none select-none">
        {madrasah?.logo_url ? (
          <img
            src={madrasah.logo_url}
            className="w-1/2 object-contain grayscale"
            crossOrigin="anonymous"
            alt=""
          />
        ) : (
          <h1 className="text-7xl font-black uppercase text-[#1E3A8A] -rotate-45">
            {madrasah?.name}
          </h1>
        )}
      </div>

      {/* Main Content Layout */}
      <div className={`relative z-10 ${pxClass} ${ptClass} ${pbClass} h-full flex flex-col justify-between`}>
        {/* TOP SECTION: Header + Student Card + Exam Table */}
        <div>
          {/* Institution Header */}
          <div className={`flex justify-between items-center border-b-2 border-double border-[#1E3A8A] ${density === "ultra" ? "pb-1.5 mb-2" : "pb-2.5 mb-2.5"}`}>
            {/* Logo */}
            <div className={`${density === "ultra" ? "w-16 h-16" : "w-[74px] h-[74px]"} shrink-0 flex items-center justify-center border-2 border-slate-200 rounded-xl bg-slate-50 overflow-hidden shadow-sm`}>
              {madrasah?.logo_url ? (
                <img
                  src={madrasah.logo_url}
                  className="max-w-full max-h-full object-contain"
                  crossOrigin="anonymous"
                  alt=""
                />
              ) : (
                <span className="text-2xl font-black text-[#1E3A8A]">
                  {madrasah?.name?.charAt(0)}
                </span>
              )}
            </div>

            {/* Institution Name & Title */}
            <div className="flex-1 text-center px-3 min-w-0">
              <h1 className={`${density === "ultra" ? "text-[18.5px]" : "text-[20.5px]"} font-black text-[#1E3A8A] leading-tight mb-0.5 uppercase max-w-[540px] mx-auto break-words`}>
                {madrasah?.name}
              </h1>
              {madrasah?.address && (
                <p className={`${density === "ultra" ? "text-[11px]" : "text-[12px]"} font-bold text-slate-600 leading-tight max-w-[540px] mx-auto`}>
                  {madrasah.address}
                </p>
              )}
              {(madrasah?.phone || madrasah?.institute_code) && (
                <p className="text-[10.5px] font-bold text-[#1E3A8A]/80 mt-0.5">
                  {madrasah?.phone ? `${t.phone}: ${toBnNum(madrasah.phone)}` : ""}
                  {madrasah?.phone && madrasah?.institute_code ? "  |  " : ""}
                  {madrasah?.institute_code ? `${t.eiin}: ${toBnNum(madrasah.institute_code)}` : ""}
                </p>
              )}
              <div className={`inline-flex items-center justify-center mt-1.5 ${density === "ultra" ? "h-7 px-4 text-[12px]" : "h-8 px-5 text-[13px]"} border-2 border-[#1E3A8A] bg-blue-50/90 text-[#1E3A8A] rounded-full font-black whitespace-nowrap shadow-sm`}>
                {t.transcriptTitle}
              </div>
            </div>

            {/* Optional Student Photo */}
            <div className={`${density === "ultra" ? "w-16" : "w-[74px]"} shrink-0 flex flex-col items-center`}>
              <div className={`${density === "ultra" ? "w-16 h-[72px]" : "w-[72px] h-[84px]"} border-2 border-[#1E3A8A] bg-white overflow-hidden shadow-sm rounded-lg p-0.5`}>
                <div className="w-full h-full bg-slate-50 overflow-hidden rounded-md border border-slate-100 flex items-center justify-center">
                  {showStudentPhoto && student?.photo_url ? (
                    <img
                      src={student.photo_url}
                      className="w-full h-full object-cover"
                      alt={student.student_name}
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-300 border border-dashed border-slate-200">
                      <svg className="w-8 h-8" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                      </svg>
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-1 text-[10px] font-black text-slate-700 leading-none">
                {isBangla ? "রোল" : "ROLL"}: {toBnNum(student?.roll ?? "-")}
              </p>
            </div>
          </div>

          {/* Exam Title & Session Line */}
          <div className={`text-center ${density === "ultra" ? "mb-1.5" : "mb-2"}`}>
            <h2 className={`${density === "ultra" ? "text-[14.5px]" : "text-[16px]"} font-black text-[#1E3A8A] leading-tight`}>
              {exam?.exam_name}
              {sessionYear ? (
                <span className="ml-2 text-slate-600 font-bold text-[12.5px]">
                  ({t.session}: {toBnNum(sessionYear)})
                </span>
              ) : null}
            </h2>
          </div>

          {/* Student Profile Card */}
          <div className={`bg-slate-50/95 border border-slate-200/90 rounded-xl ${density === "ultra" ? "px-3 py-1.5 mb-2 text-[11px]" : "px-3.5 py-2 mb-2.5 text-[12px]"} grid grid-cols-12 gap-x-3 shadow-sm`}>
            {/* Personal */}
            <div className="col-span-5 space-y-1 border-r border-slate-200 pr-2.5">
              <div className="flex items-start">
                <span className="w-[84px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.name}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className={`flex-1 font-black text-[#1E3A8A] whitespace-normal break-words leading-tight min-w-0 ${(student?.student_name || '').length > 24 ? 'text-[10.5px]' : ''}`}>{student?.student_name || "-"}</span>
              </div>
              <div className="flex items-start">
                <span className="w-[84px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.fname}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900 whitespace-normal break-words leading-tight min-w-0">{resolvedFatherName}</span>
              </div>
              <div className="flex items-start">
                <span className="w-[84px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.mname}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900 whitespace-normal break-words leading-tight min-w-0">{resolvedMotherName}</span>
              </div>
            </div>

            {/* Academic */}
            <div className="col-span-4 space-y-1 border-r border-slate-200 pr-2.5">
              <div className="flex items-start">
                <span className="w-[74px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.class}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900 whitespace-normal break-words leading-tight min-w-0">
                  {`${student?.classes?.class_name || student?.class_name || "-"}${resolvedSection ? ` (${resolvedSection})` : ""}`}
                </span>
              </div>
              <div className="flex items-center">
                <span className="w-[74px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.roll}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-slate-900">{toBnNum(student?.roll ?? "-")}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[74px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.reg}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900 truncate">{toBnNum(regOrAdmNo)}</span>
              </div>
            </div>

            {/* Merit & Attendance */}
            <div className="col-span-3 space-y-1 pl-0.5">
              <div className="flex items-center">
                <span className="w-[62px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.rank}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-black text-indigo-800">{meritPositionVal}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[62px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.attendance}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900">{formattedAttendance}</span>
              </div>
              <div className="flex items-center">
                <span className="w-[62px] text-slate-600 font-bold text-[10.5px] shrink-0 whitespace-nowrap">{t.session}</span>
                <span className="text-slate-400 font-bold mx-1">:</span>
                <span className="flex-1 font-bold text-slate-900">{toBnNum(sessionYear)}</span>
              </div>
            </div>
          </div>

          {/* Multi-Exam Subject Breakdown Table */}
          <div className="rounded-xl overflow-hidden border-[1.5px] border-[#1E3A8A]/85 shadow-sm">
            <table className="w-full border-collapse table-fixed">
              <thead>
                <tr className={`bg-[#1E3A8A] text-white ${headerText} font-black`}>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center w-[34px] align-middle`}>
                    {t.sl}
                  </th>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-2 text-left align-middle`}>
                    {t.subject}
                  </th>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center w-[46px] align-middle`}>
                    {t.full}
                  </th>
                  {terms.map((tm, tIdx) => (
                    <th
                      key={tIdx}
                      colSpan={2}
                      className={`border border-blue-800/70 ${cellPy} px-1 text-center leading-tight align-middle`}
                      style={{
                        width:
                          terms.length >= 5
                            ? "76px"
                            : terms.length === 4
                              ? "90px"
                              : terms.length === 3
                                ? "104px"
                                : "120px",
                      }}
                    >
                      <div className="font-black leading-tight break-words">{tm.examName}</div>
                    </th>
                  ))}
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center bg-blue-950/50 leading-tight w-[68px] align-middle`}>
                    <div>{t.finalTotal}</div>
                    <div className="text-blue-200 text-[8.5px] font-bold">
                      ({toBnNum(totalWeightPercent)}%)
                    </div>
                  </th>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center ${isBefaq ? "w-[74px]" : "w-[44px]"} align-middle`}>
                    {t.grade}
                  </th>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center w-[48px] align-middle`}>
                    {t.point}
                  </th>
                  <th rowSpan={2} className={`border border-blue-800/70 ${cellPy} px-1 text-center w-[48px] leading-tight align-middle`}>
                    {t.highest}
                  </th>
                </tr>
                <tr className="bg-[#173073] text-blue-100 text-[9px] font-bold">
                  {terms.map((tm, tIdx) => (
                    <React.Fragment key={`subhdr-${tIdx}`}>
                      <th className="border border-blue-800/70 py-1 px-0.5 text-center whitespace-nowrap">
                        {isBangla ? "প্রাপ্ত" : "Obt"}
                      </th>
                      <th className="border border-blue-800/70 py-1 px-0.5 text-center bg-blue-900/60 text-blue-100 font-black whitespace-nowrap">
                        {toBnNum(tm.weight)}%
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {marks.map((row, idx) => {
                  const subTerms = getSubjectTerms(row.subject_name);
                  const rowFailed = isFailGrade(row.grade);
                  const displayGrade = localizeGradeLabel(row.grade);
                  const hasFinalMark =
                    row.marks_obtained !== undefined &&
                    row.marks_obtained !== null &&
                    row.marks_obtained !== "";

                  return (
                    <tr
                      key={row.id || `${row.subject_name}_${idx}`}
                      className={`${idx % 2 === 1 ? "bg-slate-50/80" : "bg-white"} ${baseCellText}`}
                    >
                      <td className={`border border-slate-300 ${cellPy} px-1 text-center font-bold text-slate-600`}>
                        {toBnNum(idx + 1)}
                      </td>
                      <td className={`border border-slate-300 ${cellPy} px-2 text-left font-bold text-slate-900 leading-tight break-words`}>
                        <span>{row.subject_name}</span>
                        {row.is_optional && (
                          <span className="ml-1 text-[9.5px] text-indigo-700 font-bold">
                            {t.optionalTag}
                          </span>
                        )}
                      </td>
                      <td className={`border border-slate-300 ${cellPy} px-1 text-center font-bold text-slate-700`}>
                        {formatMark(row.full_marks ?? row.total_marks ?? 100)}
                      </td>

                      {terms.map((tm, tIdx) => {
                        const match = subTerms.find(
                          (st) => normalizeKey(st.examName) === normalizeKey(tm.examName)
                        );
                        const hasRaw =
                          match &&
                          match.rawMark !== undefined &&
                          match.rawMark !== null &&
                          String(match.rawMark).trim() !== "" &&
                          String(match.rawMark).trim() !== "-";
                        const hasWeighted =
                          match &&
                          match.weightedMark !== undefined &&
                          match.weightedMark !== null &&
                          String(match.weightedMark).trim() !== "" &&
                          String(match.weightedMark).trim() !== "-";

                        return (
                          <React.Fragment key={tIdx}>
                            <td
                              className={`border border-slate-300 ${cellPy} px-0.5 text-center font-bold text-slate-900 whitespace-nowrap`}
                            >
                              {hasRaw ? formatMark(match.rawMark) : "-"}
                            </td>
                            <td
                              className={`border border-slate-300 ${cellPy} px-0.5 text-center font-black text-indigo-800 bg-indigo-50/35 whitespace-nowrap`}
                            >
                              {hasWeighted ? formatMark(match.weightedMark) : "-"}
                            </td>
                          </React.Fragment>
                        );
                      })}

                      <td
                        className={`border border-slate-300 ${cellPy} px-1 text-center font-black ${primaryMarkText} ${
                          rowFailed
                            ? "bg-red-50 text-red-700"
                            : "bg-indigo-50/70 text-[#1E3A8A]"
                        }`}
                      >
                        {hasFinalMark ? formatMark(row.marks_obtained) : "-"}
                      </td>
                      <td
                        className={`border border-slate-300 ${cellPy} px-1 text-center font-black whitespace-nowrap ${
                          rowFailed ? "bg-red-50/70 text-red-700" : "text-slate-900"
                        }`}
                      >
                        {displayGrade}
                      </td>
                      <td
                        className={`border border-slate-300 ${cellPy} px-1 text-center font-bold ${
                          rowFailed ? "bg-red-50/70 text-red-700" : "text-slate-900"
                        }`}
                      >
                        {isBefaq
                          ? formatGpa(row.grade_point)
                          : hasFinalMark
                            ? formatGpa(row.grade_point)
                            : "-"}
                      </td>
                      <td className={`border border-slate-300 ${cellPy} px-1 text-center font-bold text-slate-700`}>
                        {formatMark(row.class_highest)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className={`bg-slate-100 border-t-2 border-[#1E3A8A] ${baseCellText} font-black`}>
                  <td
                    colSpan={2}
                    className={`border border-slate-300 ${cellPy} px-2 text-right text-slate-800`}
                  >
                    {t.grandTotal}:
                  </td>
                  <td className={`border border-slate-300 ${cellPy} px-1 text-center text-slate-900`}>
                    {formatMark(totalFullNum)}
                  </td>
                  {termTotals.map((tt, tIdx) => (
                    <React.Fragment key={tIdx}>
                      <td className={`border border-slate-300 ${cellPy} px-0.5 text-center font-black text-slate-900 whitespace-nowrap`}>
                        {tt.hasAnyRaw ? toBnNum(formatCleanNumber(tt.rawSum)) : "-"}
                      </td>
                      <td className={`border border-slate-300 ${cellPy} px-0.5 text-center font-black text-indigo-800 bg-indigo-50/50 whitespace-nowrap`}>
                        {tt.hasAnyRaw ? toBnNum(formatCleanNumber(tt.weightedSum)) : "-"}
                      </td>
                    </React.Fragment>
                  ))}
                  <td className={`border border-slate-300 ${cellPy} px-1 text-center bg-blue-100/80 text-[#1E3A8A] ${primaryMarkText}`}>
                    {hasAnyMark ? toBnNum(formatCleanNumber(totalObtainedNum)) : "-"}
                  </td>
                  <td className={`border border-slate-300 ${cellPy} px-1 text-center bg-blue-100/80 ${isPassed ? "text-[#1E3A8A]" : "text-red-700"}`}>
                    {finalGrade}
                  </td>
                  <td className={`border border-slate-300 ${cellPy} px-1 text-center bg-blue-100/80 ${isPassed ? "text-[#1E3A8A]" : "text-red-700"}`}>
                    {finalGpaDisplay}
                  </td>
                  <td className={`border border-slate-300 ${cellPy} px-1 text-center text-slate-500`}>
                    -
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* 1-Line Guardian Calculation Formula Note */}
          {calculationFormulaText && (
            <div className={`${density === "ultra" ? "mt-1.5 px-2.5 py-1 text-[9.5px]" : "mt-2 px-3 py-1.5 text-[10.5px]"} rounded-lg bg-indigo-50/85 border border-indigo-200/90 text-indigo-950 font-bold text-center leading-snug`}>
              ℹ️ {calculationFormulaText}
            </div>
          )}

          {/* Term-by-Term Progress Strip */}
          {termTotals.length > 0 && (
            <div className={density === "ultra" ? "mt-2" : "mt-2.5"}>
              <div className="text-[10px] font-black text-slate-600 mb-1 flex items-center gap-1.5">
                <span>📈</span>
                <span>{t.progressTitle}</span>
              </div>
              <div
                className="grid gap-2"
                style={{
                  gridTemplateColumns: `repeat(${Math.min(termTotals.length, 5)}, minmax(0, 1fr))`,
                }}
              >
                {termTotals.map((tt, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border border-slate-200 bg-slate-50/90 ${density === "ultra" ? "px-2 py-1" : "px-2.5 py-1.5"} text-center`}
                  >
                    <div className="text-[9.5px] font-black text-[#1E3A8A] truncate">
                      {tt.examName} ({toBnNum(tt.weight)}%)
                    </div>
                    <div className={`${density === "ultra" ? "text-[11.5px]" : "text-[12.5px]"} font-black text-slate-900 mt-0.5 leading-none`}>
                      {tt.hasAnyRaw
                        ? `${toBnNum(formatCleanNumber(tt.rawSum))} / ${toBnNum(formatCleanNumber(tt.fullSum))}`
                        : "-"}
                    </div>
                    {tt.hasAnyRaw && tt.fullSum > 0 && (
                      <div className="text-[9px] font-bold text-emerald-700 mt-0.5">
                        {toBnNum(formatCleanNumber(tt.pct))}% • {isBangla ? "যুক্ত:" : "Wt:"}{" "}
                        {toBnNum(formatCleanNumber(tt.weightedSum))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* BOTTOM SECTION: Final Summary, Remarks, Issue Date & Signatures */}
        <div className="mt-auto pt-2">
          {/* Summary Bar */}
          <div className={`grid grid-cols-12 gap-2.5 ${density === "ultra" ? "mb-2" : "mb-2.5"}`}>
            <div className={`col-span-8 bg-slate-50/95 rounded-xl border border-slate-200 ${density === "ultra" ? "p-2" : "p-2.5"} flex flex-col justify-between shadow-sm`}>
              <div className="grid grid-cols-3 gap-2 border-b border-slate-200 pb-1.5 mb-1.5 text-center">
                <div>
                  <div className="text-[9.5px] font-bold text-slate-500">
                    {isBangla ? "মোট প্রাপ্ত / পূর্ণমান" : "Total Obtained / Full"}
                  </div>
                  <div className={`${density === "ultra" ? "text-[13px]" : "text-[14.5px]"} font-black text-[#1E3A8A]`}>
                    {hasAnyMark
                      ? `${toBnNum(formatCleanNumber(totalObtainedNum))} / ${toBnNum(formatCleanNumber(totalFullNum))}`
                      : "-"}
                  </div>
                </div>
                <div className="border-x border-slate-200">
                  <div className="text-[9.5px] font-bold text-slate-500">{t.avgPct}</div>
                  <div className={`${density === "ultra" ? "text-[13px]" : "text-[14.5px]"} font-black text-slate-900`}>
                    {hasAnyMark ? `${toBnNum(formatCleanNumber(averagePct))}%` : "-"}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] font-bold text-slate-500">{t.rank}</div>
                  <div className={`${density === "ultra" ? "text-[13px]" : "text-[14.5px]"} font-black text-indigo-800`}>
                    🏆 {meritPositionVal}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 px-1">
                <span>
                  {t.attendance}: <strong className="text-slate-900">{formattedAttendance}</strong>
                </span>
                <span className="flex items-center gap-1">
                  <span>{t.status}:</span>
                  <strong
                    className={`font-black ${
                      !hasAnyMark
                        ? "text-slate-400"
                        : isPassed
                          ? "text-emerald-700"
                          : "text-red-700"
                    }`}
                  >
                    {hasAnyMark ? (isPassed ? `✓ ${t.passed}` : `✗ ${t.failed}`) : "-"}
                  </strong>
                </span>
              </div>
            </div>

            <div className={`col-span-4 bg-[#1E3A8A] text-white rounded-xl ${density === "ultra" ? "p-2" : "p-2.5"} flex flex-col items-center justify-center text-center shadow-sm`}>
              <p className="text-[10.5px] font-black text-blue-100 uppercase tracking-wider mb-0.5 whitespace-nowrap">
                {isBefaq
                  ? isBangla
                    ? "চূড়ান্ত বিভাগ ও গড়"
                    : "Final Division & %"
                  : isBangla
                    ? "চূড়ান্ত গ্রেড ও GPA"
                    : "Final Grade & GPA"}
              </p>
              <div className="flex flex-wrap items-baseline justify-center gap-x-1.5 leading-tight">
                <span
                  className={`${
                    finalGrade.length > 9
                      ? "text-[16px]"
                      : finalGrade.length > 4
                        ? "text-[20px]"
                        : "text-[28px]"
                  } font-black text-white leading-none`}
                >
                  {finalGrade}
                </span>
                {hasAnyMark && (
                  <span className="text-[14px] font-black text-blue-200 whitespace-nowrap">
                    ({finalGpaDisplay})
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Optional Teacher Remarks */}
          {remarkText && (
            <div className={`${density === "ultra" ? "mb-1.5 px-3 py-1.5" : "mb-2 px-3.5 py-2"} bg-blue-50/75 rounded-xl border border-blue-200/80 shadow-sm`}>
              <div className="text-[10px] font-black text-[#1E3A8A] mb-0.5">
                ✍️ {t.remarksTitle}
              </div>
              <p className={`${density === "ultra" ? "text-[10.5px]" : "text-[11.5px]"} leading-snug text-slate-800 italic`}>
                "{remarkText}"
              </p>
            </div>
          )}

          {/* Issue Date & 3 Signature Blocks */}
          <div className={`${density === "ultra" ? "pt-1" : "pt-2"} pb-1 flex justify-between items-end gap-x-4`}>
            <div className="w-36 shrink-0 border-l-4 border-[#1E3A8A]/30 pl-2.5 py-0.5">
              <p className="text-[10px] font-black text-slate-500 uppercase leading-none mb-0.5">
                {t.issueDate}
              </p>
              <p className="text-[12.5px] font-black text-[#1E3A8A]">
                {toBnNum(new Date().toLocaleDateString("en-GB"))}
              </p>
            </div>

            <div className="flex-1 flex justify-end items-end gap-x-5">
              <div className="text-center w-36">
                <div
                  className="mb-1 flex items-center justify-center"
                  style={{ height: `${sigHeight}px` }}
                >
                  <span className="text-[10px] opacity-15 select-none uppercase font-black text-slate-400">
                    Guardian
                  </span>
                </div>
                <div className="border-t-[1.5px] border-slate-800 pt-1">
                  <p className="text-[10.5px] font-black text-slate-800 leading-tight">
                    {t.guardianSign}
                  </p>
                </div>
              </div>

              <div className="text-center w-36">
                <div
                  className="mb-1 flex items-center justify-center"
                  style={{ height: `${sigHeight}px` }}
                >
                  <span className="text-[10px] opacity-15 select-none uppercase font-black text-[#1E3A8A]">
                    Controller
                  </span>
                </div>
                <div className="border-t-[1.5px] border-[#1E3A8A] pt-1">
                  <p className="text-[10.5px] font-black text-[#1E3A8A] leading-tight">
                    {t.controllerSign}
                  </p>
                </div>
              </div>

              <div className="text-center w-36 relative">
                <div
                  className="mb-1 flex items-center justify-center relative"
                  style={{ height: `${sigHeight}px` }}
                >
                  {config?.signature_url ? (
                    <img
                      src={config.signature_url}
                      style={{ height: `${sigHeight}px` }}
                      className="object-contain mix-blend-multiply"
                      alt="Sig"
                      crossOrigin="anonymous"
                    />
                  ) : (
                    <div className="w-6 h-6 border border-slate-400 rounded-full flex items-center justify-center -rotate-12 opacity-20">
                      <span className="text-[4px] font-black uppercase">Sig</span>
                    </div>
                  )}
                </div>
                <div className="border-t-[1.5px] border-[#1E3A8A] pt-1">
                  <p className="text-[10.5px] font-black text-[#1E3A8A] leading-tight">
                    {t.principalSign}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Accent Bar */}
        <div className="absolute -bottom-1 left-0 right-0 h-1 bg-[#1E3A8A]/30 pointer-events-none" />
      </div>
    </div>
  );
};
