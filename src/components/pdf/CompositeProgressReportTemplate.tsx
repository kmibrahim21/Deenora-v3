import React from 'react';
import { solaimanLipiBase64 } from '../../utils/fonts';

export interface CompositeTermColumn {
  key: string;
  label: string;
  shortLabel?: string;
  weight?: number;
  fullMarks?: number;
  isScaled?: boolean;
  isTotal?: boolean;
}

export interface CompositeTermSubjectValue {
  byCol: Record<string, number | string>;
  total: number;
}

export interface CompositeTermData {
  id: string;
  title: string;
  shortTitle?: string;
  weight: number;
  columns: CompositeTermColumn[];
  subjectValues: Record<string, CompositeTermSubjectValue>;
  grandTermTotal?: number;
}

export interface CompositeNestedMeta {
  isNested: boolean;
  terms: CompositeTermData[];
  formulaLabel?: string;
  maxNoBySubject?: Record<string, string>;
}

export interface CompositeProgressReportProps {
  student: any;
  title: string;
  subjects: string[];
  madrasah: any;
  lang?: 'en' | 'bn';
  academicYear?: string;
  className?: string;
  nestedMeta?: CompositeNestedMeta | null;
  attendanceDays?: { present?: number | string; total?: number | string } | null;
}

const normalizeKey = (val?: string | null): string =>
  String(val || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const formatClean = (val: number | string | null | undefined, maxDecimals = 2): string => {
  if (val === undefined || val === null || val === '' || val === '-') return '-';
  const num = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(num)) return String(val).trim() || '-';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(num * factor) / factor;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(maxDecimals).replace(/\.?0+$/, '');
};

const toNum = (val: any): number => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === undefined || val === null || val === '' || val === '-') return 0;
  const parsed = parseFloat(
    String(val)
      .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
      .replace(/[^0-9.-]/g, '')
  );
  return Number.isFinite(parsed) ? parsed : 0;
};

const getOrdinalEn = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '-';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const getOrdinalBn = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '-';
  const bn = String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
  if (n === 1) return `${bn}ম`;
  if (n === 2 || n === 3) return `${bn}য়`;
  if (n === 4) return `${bn}র্থ`;
  if (n === 6) return `${bn}ষ্ঠ`;
  if (n <= 10) return `${bn}ম`;
  return `${bn}তম`;
};

const shortTermName = (name: string): string => {
  const clean = String(name || '').trim();
  if (!clean) return 'Term';
  if (/1st|first|১ম|প্রথম/i.test(clean)) return '1st';
  if (/2nd|second|২য়|দ্বিতীয়/i.test(clean)) return '2nd';
  if (/3rd|third|৩য়|তৃতীয়/i.test(clean)) return '3rd';
  if (/annual|final|year|বার্ষিক/i.test(clean)) return 'Ann';
  if (/half|mid|অর্ধ/i.test(clean)) return 'Half';
  const stripped = clean
    .replace(/\bFinal\b/gi, '')
    .replace(/\bResult\b/gi, '')
    .replace(/\bExam(ination)?\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= 10) return stripped || clean;
  return stripped.slice(0, 8);
};

const compactSubColLabel = (rawLabel: string): string => {
  const clean = String(rawLabel || '').trim();
  const pctMatch = clean.match(/\(([^)]+%)\)/);
  if (pctMatch && /term|annual|final|half/i.test(clean)) {
    return pctMatch[1]; // e.g., "Term (70%)" -> "70%"
  }
  const numMatch = clean.match(/^(CT|MT)\s*\(\d+(?:\.\d+)?\)$/i);
  if (numMatch) {
    return clean.replace(/\s+/g, ' ');
  }
  return clean;
};

const getSubjectVal = <T,>(map: Record<string, T> | undefined, sub: string): T | undefined => {
  if (!map) return undefined;
  if (map[sub] !== undefined) return map[sub];
  const targetKey = normalizeKey(sub);
  for (const [k, v] of Object.entries(map)) {
    if (normalizeKey(k) === targetKey) return v;
  }
  return undefined;
};

// Executive pastel palettes per term group (matching Deenora's design language)
const TERM_PALETTES = [
  { groupBg: '#dbeafe', groupText: '#1e3a8a', subBg: '#eff6ff', totalBg: '#e0f2fe', border: '#93c5fd' }, // Blue (1st Term)
  { groupBg: '#e0e7ff', groupText: '#3730a3', subBg: '#eef2ff', totalBg: '#e0e7ff', border: '#a5b4fc' }, // Indigo (2nd Term)
  { groupBg: '#d1fae5', groupText: '#065f46', subBg: '#ecfdf5', totalBg: '#d1fae5', border: '#6ee7b7' }, // Emerald (Annual)
  { groupBg: '#f3e8ff', groupText: '#6b21a8', subBg: '#faf5ff', totalBg: '#f3e8ff', border: '#d8b4fe' }, // Purple (Extra)
];

export const CompositeProgressReportTemplate: React.FC<CompositeProgressReportProps> = ({
  student,
  title,
  subjects,
  madrasah,
  lang = 'en',
  academicYear,
  className,
  nestedMeta,
  attendanceDays,
}) => {
  const isBn = lang === 'bn';

  const config = React.useMemo(() => {
    let cfg = madrasah?.config_json || {};
    if (typeof cfg === 'string') {
      try {
        cfg = JSON.parse(cfg);
      } catch {
        cfg = {};
      }
    }
    return cfg || {};
  }, [madrasah?.config_json]);

  const toLocaleNum = React.useCallback(
    (val: string | number | null | undefined): string => {
      if (val === null || val === undefined) return '';
      const s = String(val);
      return isBn ? s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : s;
    },
    [isBn]
  );

  // Normalized term structure: supports BOTH nested Grand Finals AND single-tier Final Results
  const effectiveTerms: CompositeTermData[] = React.useMemo(() => {
    const provided = nestedMeta?.terms || student?.nestedTermBreakdown?.terms;
    if (Array.isArray(provided) && provided.length > 0) {
      return provided;
    }

    const rawTb = student?.termBreakdown;
    if (!rawTb || typeof rawTb !== 'object') return [];

    const orderedExamNames: Array<{ name: string; weight: number }> = [];
    const seen = new Set<string>();
    Object.values(rawTb).forEach((arr: any) => {
      if (!Array.isArray(arr)) return;
      arr.forEach((tb: any) => {
        const ename = String(tb?.examName || '').trim();
        const k = normalizeKey(ename);
        if (ename && !seen.has(k)) {
          seen.add(k);
          orderedExamNames.push({ name: ename, weight: Number(tb?.weight) || 0 });
        }
      });
    });

    if (orderedExamNames.length === 0) return [];

    return orderedExamNames.map((ex, idx) => {
      const exKey = normalizeKey(ex.name);
      const showRawAndScaled = ex.weight > 0 && ex.weight !== 100;
      const columns: CompositeTermColumn[] = showRawAndScaled
        ? [
            { key: 'raw', label: 'Obt.', fullMarks: 100 },
            { key: 'scaled', label: `${formatClean(ex.weight, 1)}%`, weight: ex.weight, isScaled: true },
          ]
        : [{ key: 'raw', label: 'Marks', fullMarks: 100 }];

      const subjectValues: Record<string, CompositeTermSubjectValue> = {};
      let grandTermTotal = 0;

      subjects.forEach((sub) => {
        const subArr = getSubjectVal<any[]>(rawTb, sub) || [];
        const entry = subArr.find((t) => normalizeKey(t?.examName) === exKey);
        const rawMark = entry?.rawMark !== undefined ? toNum(entry.rawMark) : 0;
        const weightedMark = entry?.weightedMark !== undefined ? toNum(entry.weightedMark) : rawMark;
        grandTermTotal += rawMark;
        subjectValues[sub] = {
          byCol: showRawAndScaled ? { raw: rawMark, scaled: weightedMark } : { raw: rawMark },
          total: showRawAndScaled ? weightedMark : rawMark,
        };
      });

      return {
        id: `exam_${idx}`,
        title: ex.name,
        shortTitle: shortTermName(ex.name),
        weight: ex.weight,
        columns,
        subjectValues,
        grandTermTotal: Math.round(grandTermTotal * 100) / 100,
      };
    });
  }, [nestedMeta?.terms, student?.nestedTermBreakdown?.terms, student?.termBreakdown, subjects]);

  const isNestedMode = Boolean(
    nestedMeta?.isNested ||
      (student?.nestedTermBreakdown?.isNested &&
        Array.isArray(student?.nestedTermBreakdown?.terms) &&
        student.nestedTermBreakdown.terms.length > 0)
  );

  // Formula badge e.g. "25%+25%+50%"
  const formulaShort = React.useMemo(() => {
    if (effectiveTerms.length > 0) {
      return effectiveTerms.map((t) => `${formatClean(t.weight, 1)}%`).join(' + ');
    }
    return isBn ? 'চূড়ান্ত' : 'Final';
  }, [effectiveTerms, isBn]);

  const isCompactRows = subjects.length >= 11;
  const isVeryManyRows = subjects.length >= 14;
  const cellPadY = isVeryManyRows ? '3.5px' : isCompactRows ? '4.5px' : '6px';
  const cellPadX = isCompactRows ? '4px' : '5px';
  const bodyFontSize = isVeryManyRows ? '10.5px' : isCompactRows ? '11px' : '11.5px';
  const headerFontSize = isVeryManyRows ? '10px' : '10.5px';

  const resolvedClassName = className || student?.classes?.class_name || student?.class_name || '';
  const resolvedYear = academicYear || student?.academic_year || '';
  const reportTitle = React.useMemo(() => {
    const cleanTitle = String(title || '').trim();
    const yearSuffix = resolvedYear && !cleanTitle.includes(String(resolvedYear)) ? ` ${resolvedYear}` : '';
    const alreadyHasPrefix =
      /progress\s*report/i.test(cleanTitle) ||
      cleanTitle.includes('অগ্রগতি প্রতিবেদন') ||
      cleanTitle.includes('প্রোগ্রেস রিপোর্ট');
    if (alreadyHasPrefix) {
      return `${cleanTitle.toUpperCase()}${yearSuffix}`;
    }
    const prefix = isBn ? 'প্রোগ্রেস রিপোর্ট' : 'PROGRESS REPORT';
    return `${prefix} — ${cleanTitle.toUpperCase()}${yearSuffix}`;
  }, [title, resolvedYear, isBn]);

  const studentRollOrId = student?.roll ?? student?.student_id_number ?? student?.id_number ?? '-';
  const studentName = student?.student_name || '-';

  // Compute Total GP across main (non-optional) subjects
  const totalGpValue = React.useMemo(() => {
    let sum = 0;
    let foundAny = false;
    subjects.forEach((sub) => {
      const det = getSubjectVal<any>(student?.subjectDetails, sub);
      if (!det || det.is_optional) return;
      const gp = parseFloat(String(det.grade_point ?? ''));
      if (Number.isFinite(gp)) {
        sum += gp;
        foundAny = true;
      }
    });
    if (!foundAny) return '-';
    return formatClean(sum, 2);
  }, [subjects, student?.subjectDetails]);

  // Term totals & Grand Total
  const termTotalsSum = React.useMemo(() => {
    return effectiveTerms.map((tm) => {
      let sum = 0;
      subjects.forEach((sub) => {
        const val = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
        sum += toNum(val?.total);
      });
      return Math.round(sum * 100) / 100;
    });
  }, [effectiveTerms, subjects]);

  const grandTotalSum = React.useMemo(() => {
    const explicit = parseFloat(String(student?.total ?? ''));
    if (Number.isFinite(explicit)) return Math.round(explicit * 100) / 100;
    let sum = 0;
    subjects.forEach((sub) => {
      sum += toNum(student?.subjectDetails?.[sub]?.marks_obtained ?? student?.marks?.[sub]);
    });
    return Math.round(sum * 100) / 100;
  }, [student?.total, student?.subjectDetails, student?.marks, subjects]);

  const grandTotalWeightedSharesSum = React.useMemo(() => {
    if (!isNestedMode) return termTotalsSum;
    return effectiveTerms.map((tm) => {
      let sum = 0;
      subjects.forEach((sub) => {
        const val = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
        sum += toNum(val?.total) * (tm.weight / 100);
      });
      return Math.round(sum * 100) / 100;
    });
  }, [effectiveTerms, subjects, isNestedMode, termTotalsSum]);

  const meritNumber = Number(student?.rank ?? student?.merit_position ?? 0);
  const meritLabel =
    meritNumber > 0 ? (isBn ? getOrdinalBn(meritNumber) : getOrdinalEn(meritNumber)) : '-';

  const resolvedPresent = attendanceDays?.present ?? student?.attendanceDays?.present ?? '';
  const resolvedTotalDays = attendanceDays?.total ?? student?.attendanceDays?.total ?? '';
  const hasPresentValue = resolvedPresent !== '' && resolvedPresent !== null && resolvedPresent !== undefined;
  const hasTotalDaysValue =
    resolvedTotalDays !== '' && resolvedTotalDays !== null && resolvedTotalDays !== undefined;

  const teacherRemark = student?.smart_remarks || student?.teacher_remarks || '';
  const signatureUrl = config?.signature_url || '';
  const logoUrl = madrasah?.logo_url || '';
  const showStudentPhoto = config?.modules?.student_photo === true && Boolean(student?.photo_url);

  const isOverallFail = student?.grade === 'F' || parseFloat(String(student?.gpa ?? '')) === 0;

  const gradeScaleRows = [
    { range: '80-100', grade: 'A+', gp: '5.0' },
    { range: '70-79', grade: 'A', gp: '4.0' },
    { range: '60-69', grade: 'A-', gp: '3.5' },
    { range: '50-59', grade: 'B', gp: '3.0' },
    { range: '40-49', grade: 'C', gp: '2.0' },
    { range: '33-39', grade: 'D', gp: '1.0' },
    { range: '0-32', grade: 'F', gp: '0.0' },
  ];

  const getMaxNo = (sub: string): string => {
    const fromMeta = getSubjectVal<string>(nestedMeta?.maxNoBySubject, sub);
    if (fromMeta !== undefined && fromMeta !== '') return toLocaleNum(fromMeta);
    const fromStudentMeta = getSubjectVal<string>(student?.nestedTermBreakdown?.maxNoBySubject, sub);
    if (fromStudentMeta !== undefined && fromStudentMeta !== '') return toLocaleNum(fromStudentMeta);
    const det = getSubjectVal<any>(student?.subjectDetails, sub);
    const fallback = det?.max_no ?? det?.class_highest;
    if (fallback !== undefined && fallback !== null && String(fallback).trim() !== '') {
      return toLocaleNum(fallback);
    }
    return '-';
  };

  const cellBorder = '1px solid #cbd5e1';

  const CheckboxItem = ({ label }: { label: string }) => (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        fontSize: '10.5px',
        fontWeight: 600,
        color: '#1e293b',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: '12px',
          height: '12px',
          border: '1.5px solid #475569',
          borderRadius: '2.5px',
          backgroundColor: '#ffffff',
          flexShrink: 0,
        }}
      />
      {label}
    </span>
  );

  // Number of columns in the Final Combined group header (shares + Final + Grade + GP + Max)
  const finalGroupColSpan = (isNestedMode ? effectiveTerms.length : 0) + 4;

  return (
    <div
      className="pdf-page-container print-container composite-progress-report"
      style={{
        width: '1400px',
        height: '990px',
        padding: '22px 26px',
        boxSizing: 'border-box',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily:
          "'SolaimanLipi', 'Noto Sans Bengali', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <style>{`
        @font-face {
          font-family: 'SolaimanLipi';
          src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype');
          font-weight: normal;
          font-style: normal;
        }
        .composite-progress-report, .composite-progress-report * {
          box-sizing: border-box;
        }
        .composite-progress-report table {
          border-collapse: collapse;
        }
      `}</style>

      {/* Outer Institutional Double Border Frame (Royal Navy + 3px white gap + slate inner) */}
      <div
        style={{
          flex: 1,
          border: '2.5px solid #1e3a8a',
          padding: '3px',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '4px',
          backgroundColor: '#ffffff',
        }}
      >
        <div
          style={{
            flex: 1,
            border: '1px solid #94a3b8',
            padding: '16px 20px 14px 20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#ffffff',
          }}
        >
          {/* Subtle Centered Institution Logo Watermark */}
          {logoUrl && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                opacity: 0.04,
                pointerEvents: 'none',
                zIndex: 0,
              }}
            >
              <img
                src={logoUrl}
                alt=""
                crossOrigin="anonymous"
                style={{
                  width: '440px',
                  height: '440px',
                  objectFit: 'contain',
                  filter: 'grayscale(100%)',
                }}
              />
            </div>
          )}

          {/* MAIN CONTENT (ABOVE WATERMARK) */}
          <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {/* 1. 3-COLUMN EXECUTIVE HEADER */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                paddingBottom: '10px',
                borderBottom: '2px solid #e2e8f0',
              }}
            >
              {/* Left: Institution Logo (omitted cleanly when not configured) */}
              <div style={{ width: '210px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
                {logoUrl && (
                  <div
                    style={{
                      width: '82px',
                      height: '82px',
                      borderRadius: '14px',
                      padding: '3px',
                      border: '1.5px solid #cbd5e1',
                      boxShadow: '0 0 0 3px #f1f5f9',
                      backgroundColor: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <img
                      src={logoUrl}
                      alt="Logo"
                      crossOrigin="anonymous"
                      style={{
                        width: '74px',
                        height: '74px',
                        objectFit: 'contain',
                        borderRadius: '10px',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Center: Institution Name, Address & Navy Pill Title Badge */}
              <div style={{ flex: 1, textAlign: 'center' }}>
                <div
                  style={{
                    fontSize: '24px',
                    fontWeight: 900,
                    color: '#0f172a',
                    lineHeight: 1.15,
                    letterSpacing: '0.3px',
                  }}
                >
                  {madrasah?.name || (isBn ? 'শিক্ষা প্রতিষ্ঠান' : 'Institution Name')}
                </div>
                {madrasah?.address && (
                  <div
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#475569',
                      marginTop: '3px',
                      lineHeight: 1.3,
                    }}
                  >
                    {madrasah.address}
                    {madrasah?.phone ? `  •  ${isBn ? 'ফোন' : 'Phone'}: ${toLocaleNum(madrasah.phone)}` : ''}
                  </div>
                )}
                <div style={{ marginTop: '7px' }}>
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '4px 20px',
                      backgroundColor: '#1e3a8a',
                      color: '#ffffff',
                      borderRadius: '999px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      letterSpacing: '0.7px',
                      boxShadow: '0 1px 2px rgba(15,23,42,0.12)',
                    }}
                  >
                    {reportTitle}
                  </span>
                </div>
              </div>

              {/* Right: Sleek Compact Grading Scale Mini-Table */}
              <div style={{ width: '210px', flexShrink: 0, display: 'flex', justifyContent: 'flex-end' }}>
                <table
                  style={{
                    width: '198px',
                    fontSize: '9.5px',
                    lineHeight: 1.15,
                    border: '1px solid #cbd5e1',
                    borderRadius: '4px',
                    overflow: 'hidden',
                  }}
                >
                  <thead>
                    <tr style={{ backgroundColor: '#e2e8f0', color: '#0f172a' }}>
                      <th colSpan={3} style={{ padding: '2.5px 5px', fontWeight: 800, textAlign: 'center', fontSize: '9.5px', borderBottom: '1px solid #cbd5e1' }}>
                        {isBn ? 'গ্রেডিং স্কেল' : 'GRADING SCALE'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {gradeScaleRows.map((gs, idx) => (
                      <tr key={gs.range} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc' }}>
                        <td style={{ padding: '1.5px 5px', fontWeight: 600, color: '#334155', borderBottom: idx < 6 ? '1px solid #e2e8f0' : 'none' }}>
                          {gs.range}
                        </td>
                        <td style={{ padding: '1.5px 4px', fontWeight: 800, color: gs.grade === 'F' ? '#b91c1c' : '#1e3a8a', textAlign: 'center', borderBottom: idx < 6 ? '1px solid #e2e8f0' : 'none' }}>
                          {gs.grade}
                        </td>
                        <td style={{ padding: '1.5px 5px', fontWeight: 700, color: '#475569', textAlign: 'right', borderBottom: idx < 6 ? '1px solid #e2e8f0' : 'none' }}>
                          ({gs.gp})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 2. SLEEK STUDENT INFO & 4 KPI SUMMARY BADGES BAR */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                backgroundColor: '#f8fafc',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '10px 16px',
              }}
            >
              {/* Left: Student Identity */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                {showStudentPhoto && (
                  <img
                    src={student.photo_url}
                    alt="Student"
                    crossOrigin="anonymous"
                    style={{
                      width: '46px',
                      height: '52px',
                      objectFit: 'cover',
                      borderRadius: '6px',
                      border: '1.5px solid #cbd5e1',
                      flexShrink: 0,
                    }}
                  />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a', lineHeight: 1.2 }}>
                    {studentName}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: '14px',
                      marginTop: '3px',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    {resolvedClassName && (
                      <span>
                        <strong style={{ color: '#64748b', fontWeight: 700 }}>{isBn ? 'শ্রেণি: ' : 'Class: '}</strong>
                        {resolvedClassName}
                        {student?.section_name ? ` (${student.section_name})` : ''}
                      </span>
                    )}
                    <span>
                      <strong style={{ color: '#64748b', fontWeight: 700 }}>{isBn ? 'রোল / আইডি: ' : 'Roll / ID: '}</strong>
                      {toLocaleNum(studentRollOrId)}
                    </span>
                    {resolvedYear && (
                      <span>
                        <strong style={{ color: '#64748b', fontWeight: 700 }}>{isBn ? 'শিক্ষাবর্ষ: ' : 'Year: '}</strong>
                        {toLocaleNum(resolvedYear)}
                      </span>
                    )}
                    {student?.father_name && (
                      <span>
                        <strong style={{ color: '#64748b', fontWeight: 700 }}>{isBn ? 'পিতা: ' : 'Father: '}</strong>
                        {student.father_name}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: 4 Colored KPI Summary Badges */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                {/* Grand Total (Navy) */}
                <div
                  style={{
                    minWidth: '104px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#1e3a8a',
                    color: '#ffffff',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '9.5px', fontWeight: 700, opacity: 0.85, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    {isBn ? 'মোট নম্বর' : 'Grand Total'}
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, lineHeight: 1.15, marginTop: '1px' }}>
                    {toLocaleNum(formatClean(grandTotalSum, 2))}
                  </div>
                </div>

                {/* GPA (Emerald) */}
                <div
                  style={{
                    minWidth: '82px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    backgroundColor: isOverallFail ? '#fee2e2' : '#d1fae5',
                    border: `1.5px solid ${isOverallFail ? '#ef4444' : '#10b981'}`,
                    color: isOverallFail ? '#991b1b' : '#065f46',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '9.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    GPA
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, lineHeight: 1.15, marginTop: '1px' }}>
                    {toLocaleNum(student?.gpa ?? '-')}
                  </div>
                </div>

                {/* Grade (Indigo) */}
                <div
                  style={{
                    minWidth: '76px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    backgroundColor: isOverallFail ? '#fee2e2' : '#e0e7ff',
                    border: `1.5px solid ${isOverallFail ? '#ef4444' : '#6366f1'}`,
                    color: isOverallFail ? '#991b1b' : '#312e81',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '9.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    {isBn ? 'গ্রেড' : 'Grade'}
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, lineHeight: 1.15, marginTop: '1px' }}>
                    {student?.grade || '-'}
                  </div>
                </div>

                {/* Merit Position (Amber) */}
                <div
                  style={{
                    minWidth: '94px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#fef3c7',
                    border: '1.5px solid #f59e0b',
                    color: '#92400e',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '9.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    {isBn ? 'মেধাক্রম' : 'Merit'}
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, lineHeight: 1.15, marginTop: '1px' }}>
                    {meritLabel}
                  </div>
                </div>
              </div>
            </div>

            {/* 3. SPACIOUS, COLOR-CODED ACADEMIC REPORT TABLE */}
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '5px',
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 900, color: '#1e3a8a', letterSpacing: '0.3px', textTransform: 'uppercase' }}>
                  {isBn ? '১. একাডেমিক ফলাফল বিবরণী' : '1. Academic Performance Report'}
                </span>
                {student?.total_full_marks && (
                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b' }}>
                    {isBn ? 'পূর্ণমান: ' : 'Full Marks: '}
                    {toLocaleNum(formatClean(student.total_full_marks, 1))}
                    {student?.average ? `  •  ${isBn ? 'গড়: ' : 'Avg: '}${toLocaleNum(student.average)}%` : ''}
                  </span>
                )}
              </div>

              <table
                style={{
                  width: '100%',
                  border: '1.5px solid #94a3b8',
                  fontSize: bodyFontSize,
                  lineHeight: 1.25,
                }}
              >
                <thead>
                  {/* Row 1: Color-Coded Term Group Headers */}
                  <tr>
                    <th
                      rowSpan={2}
                      style={{
                        backgroundColor: '#1e293b',
                        color: '#ffffff',
                        border: '1px solid #334155',
                        padding: `6px 8px`,
                        textAlign: 'left',
                        fontWeight: 800,
                        fontSize: '11px',
                        minWidth: '148px',
                        verticalAlign: 'middle',
                      }}
                    >
                      {isBn ? 'বিষয়' : 'Subject'}
                    </th>

                    {effectiveTerms.map((tm, tIdx) => {
                      const pal = TERM_PALETTES[tIdx % TERM_PALETTES.length];
                      const span = isNestedMode ? tm.columns.length + 1 : tm.columns.length;
                      return (
                        <th
                          key={`grp_${tm.id}`}
                          colSpan={span}
                          style={{
                            backgroundColor: pal.groupBg,
                            color: pal.groupText,
                            border: `1px solid ${pal.border}`,
                            padding: '5px 4px',
                            textAlign: 'center',
                            fontWeight: 800,
                            fontSize: '11px',
                            verticalAlign: 'middle',
                          }}
                        >
                          {tm.title}
                        </th>
                      );
                    })}

                    <th
                      colSpan={finalGroupColSpan}
                      style={{
                        backgroundColor: '#fef3c7',
                        color: '#92400e',
                        border: '1px solid #fcd34d',
                        padding: '5px 4px',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: '11px',
                        verticalAlign: 'middle',
                      }}
                    >
                      {isNestedMode
                        ? `${isBn ? 'চূড়ান্ত সমন্বিত' : 'Final Combined'} (${toLocaleNum(formulaShort)})`
                        : isBn
                        ? 'চূড়ান্ত ফলাফল'
                        : 'Final Summary'}
                    </th>
                  </tr>

                  {/* Row 2: Crisp Sub-Column Headers (min 10px font) */}
                  <tr>
                    {effectiveTerms.map((tm, tIdx) => {
                      const pal = TERM_PALETTES[tIdx % TERM_PALETTES.length];
                      return (
                        <React.Fragment key={`subhdr_${tm.id}`}>
                          {tm.columns.map((col) => (
                            <th
                              key={`col_${tm.id}_${col.key}`}
                              style={{
                                backgroundColor: pal.subBg,
                                color: pal.groupText,
                                border: `1px solid ${pal.border}`,
                                padding: '4px 3px',
                                textAlign: 'center',
                                fontWeight: 700,
                                fontSize: headerFontSize,
                                verticalAlign: 'middle',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {compactSubColLabel(col.label)}
                            </th>
                          ))}
                          {isNestedMode && (
                            <th
                              style={{
                                backgroundColor: pal.groupBg,
                                color: pal.groupText,
                                border: `1px solid ${pal.border}`,
                                padding: '4px 3px',
                                textAlign: 'center',
                                fontWeight: 900,
                                fontSize: headerFontSize,
                                verticalAlign: 'middle',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {isBn ? 'মোট' : 'Total'}
                            </th>
                          )}
                        </React.Fragment>
                      );
                    })}

                    {/* Weighted term contribution headers (e.g. "1st 25%", "2nd 25%", "Ann 50%") */}
                    {isNestedMode &&
                      effectiveTerms.map((tm) => (
                        <th
                          key={`gshare_${tm.id}`}
                          style={{
                            backgroundColor: '#fffbeb',
                            color: '#92400e',
                            border: '1px solid #fcd34d',
                            padding: '4px 3px',
                            textAlign: 'center',
                            fontWeight: 700,
                            fontSize: headerFontSize,
                            verticalAlign: 'middle',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {`${shortTermName(tm.shortTitle || tm.title)} ${toLocaleNum(`${formatClean(tm.weight, 1)}%`)}`}
                        </th>
                      ))}

                    {/* Single Bold FINAL Column */}
                    <th
                      style={{
                        backgroundColor: '#fde68a',
                        color: '#78350f',
                        border: '1px solid #f59e0b',
                        padding: '4px 5px',
                        textAlign: 'center',
                        fontWeight: 900,
                        fontSize: '10.5px',
                        verticalAlign: 'middle',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {isBn ? 'চূড়ান্ত' : 'Final'}
                    </th>
                    <th
                      style={{
                        backgroundColor: '#f1f5f9',
                        color: '#0f172a',
                        border: cellBorder,
                        padding: '4px 4px',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: headerFontSize,
                        verticalAlign: 'middle',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {isBn ? 'গ্রেড' : 'Grade'}
                    </th>
                    <th
                      style={{
                        backgroundColor: '#f1f5f9',
                        color: '#0f172a',
                        border: cellBorder,
                        padding: '4px 4px',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: headerFontSize,
                        verticalAlign: 'middle',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      GP
                    </th>
                    <th
                      style={{
                        backgroundColor: '#f1f5f9',
                        color: '#0f172a',
                        border: cellBorder,
                        padding: '4px 4px',
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: headerFontSize,
                        verticalAlign: 'middle',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {isBn ? 'সর্বোচ্চ' : 'Max'}
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {subjects.map((sub, idx) => {
                    const det = getSubjectVal<any>(student?.subjectDetails, sub) || {};
                    const isOpt = Boolean(det?.is_optional);
                    const isFail = Boolean(det?.failed) || det?.grade === 'F';
                    const grandMarkRaw = det?.marks_obtained ?? student?.marks?.[sub];
                    const grandMarkNum = Math.round(toNum(grandMarkRaw) * 100) / 100;
                    const rowBg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';

                    return (
                      <tr key={`subrow_${sub}_${idx}`} style={{ backgroundColor: rowBg }}>
                        {/* Subject Name */}
                        <td
                          style={{
                            border: cellBorder,
                            padding: `${cellPadY} 8px`,
                            fontWeight: 700,
                            color: '#0f172a',
                            textAlign: 'left',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {sub}
                          {isOpt && (
                            <span style={{ fontSize: '9.5px', color: '#64748b', fontWeight: 600 }}>
                              {isBn ? ' (ঐচ্ছিক)' : ' (Opt)'}
                            </span>
                          )}
                        </td>

                        {/* Term Columns & Bold Term Totals */}
                        {effectiveTerms.map((tm, tIdx) => {
                          const pal = TERM_PALETTES[tIdx % TERM_PALETTES.length];
                          const subVal = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
                          return (
                            <React.Fragment key={`val_${tm.id}_${sub}`}>
                              {tm.columns.map((col) => {
                                const cellVal = subVal?.byCol?.[col.key];
                                const display =
                                  cellVal === undefined || cellVal === null || cellVal === '' || cellVal === '-'
                                    ? '-'
                                    : toLocaleNum(formatClean(cellVal, 2));
                                return (
                                  <td
                                    key={`c_${tm.id}_${col.key}_${sub}`}
                                    style={{
                                      border: cellBorder,
                                      padding: `${cellPadY} ${cellPadX}`,
                                      textAlign: 'center',
                                      color: col.isScaled ? '#1e293b' : '#334155',
                                      fontWeight: col.isScaled ? 600 : 500,
                                      fontVariantNumeric: 'tabular-nums',
                                    }}
                                  >
                                    {display}
                                  </td>
                                );
                              })}
                              {isNestedMode && (
                                <td
                                  style={{
                                    border: cellBorder,
                                    padding: `${cellPadY} ${cellPadX}`,
                                    textAlign: 'center',
                                    fontWeight: 800,
                                    color: pal.groupText,
                                    backgroundColor: pal.subBg,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {subVal ? toLocaleNum(formatClean(subVal.total, 2)) : '-'}
                                </td>
                              )}
                            </React.Fragment>
                          );
                        })}

                        {/* Grand Final Weighted Shares */}
                        {isNestedMode &&
                          effectiveTerms.map((tm) => {
                            const subVal = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
                            const share = Math.round(toNum(subVal?.total) * (tm.weight / 100) * 100) / 100;
                            return (
                              <td
                                key={`gs_${tm.id}_${sub}`}
                                style={{
                                  border: cellBorder,
                                  padding: `${cellPadY} ${cellPadX}`,
                                  textAlign: 'center',
                                  color: '#475569',
                                  fontWeight: 600,
                                  fontVariantNumeric: 'tabular-nums',
                                }}
                              >
                                {subVal ? toLocaleNum(formatClean(share, 2)) : '-'}
                              </td>
                            );
                          })}

                        {/* Single Bold FINAL Mark */}
                        <td
                          style={{
                            border: '1px solid #f59e0b',
                            padding: `${cellPadY} ${cellPadX}`,
                            textAlign: 'center',
                            fontWeight: 900,
                            color: isFail ? '#b91c1c' : '#78350f',
                            backgroundColor: isFail ? '#fef2f2' : '#fffbeb',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(grandMarkNum, 2))}
                        </td>

                        {/* Grade */}
                        <td
                          style={{
                            border: cellBorder,
                            padding: `${cellPadY} ${cellPadX}`,
                            textAlign: 'center',
                            fontWeight: 800,
                            color: isFail ? '#dc2626' : '#1e3a8a',
                          }}
                        >
                          {det?.grade || '-'}
                        </td>

                        {/* GP */}
                        <td
                          style={{
                            border: cellBorder,
                            padding: `${cellPadY} ${cellPadX}`,
                            textAlign: 'center',
                            fontWeight: 700,
                            color: isFail ? '#dc2626' : '#0f172a',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {det?.grade_point ? toLocaleNum(formatClean(det.grade_point, 2)) : '-'}
                        </td>

                        {/* Highest / Max */}
                        <td
                          style={{
                            border: cellBorder,
                            padding: `${cellPadY} ${cellPadX}`,
                            textAlign: 'center',
                            fontWeight: 600,
                            color: '#475569',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {getMaxNo(sub)}
                        </td>
                      </tr>
                    );
                  })}

                  {/* STRONG BOTTOM TOTAL MARKS SUMMARY ROW */}
                  <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #64748b' }}>
                    <td
                      style={{
                        border: cellBorder,
                        padding: '7px 8px',
                        textAlign: 'left',
                        fontSize: '12px',
                        fontWeight: 900,
                        color: '#0f172a',
                      }}
                    >
                      {isBn ? 'মোট নম্বর' : 'Total Marks'}
                    </td>

                    {effectiveTerms.map((tm, tIdx) => {
                      const pal = TERM_PALETTES[tIdx % TERM_PALETTES.length];
                      return isNestedMode ? (
                        <React.Fragment key={`tot_${tm.id}`}>
                          <td
                            colSpan={tm.columns.length}
                            style={{
                              border: cellBorder,
                              padding: '7px 4px',
                              textAlign: 'right',
                              fontSize: '10px',
                              fontWeight: 700,
                              color: '#64748b',
                            }}
                          >
                            {isBn ? 'টার্ম মোট:' : 'Term Tot:'}
                          </td>
                          <td
                            style={{
                              border: cellBorder,
                              padding: '7px 4px',
                              textAlign: 'center',
                              fontSize: '12px',
                              fontWeight: 900,
                              color: pal.groupText,
                              backgroundColor: pal.groupBg,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {toLocaleNum(formatClean(termTotalsSum[tIdx], 2))}
                          </td>
                        </React.Fragment>
                      ) : (
                        <td
                          key={`tot_${tm.id}`}
                          colSpan={tm.columns.length}
                          style={{
                            border: cellBorder,
                            padding: '7px 4px',
                            textAlign: 'center',
                            fontSize: '12px',
                            fontWeight: 900,
                            color: pal.groupText,
                            backgroundColor: pal.groupBg,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(termTotalsSum[tIdx], 2))}
                        </td>
                      );
                    })}

                    {isNestedMode &&
                      grandTotalWeightedSharesSum.map((val, tIdx) => (
                        <td
                          key={`gtots_${tIdx}`}
                          style={{
                            border: cellBorder,
                            padding: '7px 4px',
                            textAlign: 'center',
                            fontSize: '11px',
                            fontWeight: 800,
                            color: '#475569',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(val, 2))}
                        </td>
                      ))}

                    {/* Grand Total */}
                    <td
                      style={{
                        border: '1.5px solid #f59e0b',
                        padding: '7px 4px',
                        textAlign: 'center',
                        fontSize: '12.5px',
                        fontWeight: 900,
                        color: '#78350f',
                        backgroundColor: '#fef3c7',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {toLocaleNum(formatClean(grandTotalSum, 2))}
                    </td>

                    {/* Final Grade */}
                    <td
                      style={{
                        border: cellBorder,
                        padding: '7px 4px',
                        textAlign: 'center',
                        fontSize: '12px',
                        fontWeight: 900,
                        color: isOverallFail ? '#dc2626' : '#1e3a8a',
                      }}
                    >
                      {student?.grade || '-'}
                    </td>

                    {/* Total GP / GPA */}
                    <td
                      style={{
                        border: cellBorder,
                        padding: '5px 3px',
                        textAlign: 'center',
                        fontSize: '10.5px',
                        fontWeight: 900,
                        color: '#065f46',
                        lineHeight: 1.15,
                      }}
                    >
                      <div>{toLocaleNum(totalGpValue)}</div>
                      <div style={{ fontSize: '9px', color: '#475569', fontWeight: 700 }}>
                        {isBn ? 'GPA:' : 'GPA:'} {toLocaleNum(student?.gpa ?? '-')}
                      </div>
                    </td>

                    {/* Merit Rank / Max Placeholder */}
                    <td
                      style={{
                        border: cellBorder,
                        padding: '7px 4px',
                        textAlign: 'center',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        color: '#92400e',
                      }}
                    >
                      {meritLabel}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 4. CLEAN, BALANCED BOTTOM SECTION (LEFT 58%: SBA & ATTENDANCE | RIGHT 42%: REMARKS & 3 SIGNATURES) */}
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'flex',
              alignItems: 'stretch',
              gap: '16px',
              marginTop: '14px',
            }}
          >
            {/* Left 58%: SBA & Attendance Card */}
            <div
              style={{
                width: '58%',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                overflow: 'hidden',
                backgroundColor: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  backgroundColor: '#f1f5f9',
                  borderBottom: '1px solid #cbd5e1',
                  padding: '5px 12px',
                  fontSize: '10.5px',
                  fontWeight: 900,
                  color: '#1e3a8a',
                  letterSpacing: '0.4px',
                  textTransform: 'uppercase',
                }}
              >
                {isBn ? '২. SBA মূল্যায়ন ও উপস্থিতি' : '2. SBA Evaluation & Attendance'}
              </div>

              <div style={{ padding: '8px 14px', display: 'flex', flexDirection: 'column', gap: '7px', flex: 1, justifyContent: 'space-between' }}>
                {[
                  { label: isBn ? 'সামাজিক ও নৈতিক মূল্যবোধ' : 'Social & Moral Values' },
                  { label: isBn ? 'সহ-পাঠ্যক্রমিক কার্যক্রম' : 'Co-curricular Activities' },
                  { label: isBn ? 'শ্রেণিকক্ষের আচরণ' : 'Classroom Behavior' },
                ].map((item) => (
                  <div
                    key={item.label}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: '1px dashed #e2e8f0',
                      paddingBottom: '5px',
                    }}
                  >
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>{item.label}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                      <CheckboxItem label={isBn ? 'উত্তম' : 'Excellent'} />
                      <CheckboxItem label={isBn ? 'ভালো' : 'Good'} />
                      <CheckboxItem label={isBn ? 'উন্নয়ন প্রয়োজন' : 'Needs Improvement'} />
                    </div>
                  </div>
                ))}

                {/* Attendance / Working Days Inline Row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '2px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: '#1e3a8a' }}>
                    {isBn ? 'উপস্থিতি / মোট কার্যদিবস' : 'Attendance / Working Days'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#475569' }}>
                        {isBn ? 'উপস্থিত:' : 'Present:'}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '62px',
                          height: '22px',
                          padding: '0 8px',
                          border: '1.25px solid #94a3b8',
                          borderRadius: '4px',
                          backgroundColor: '#f8fafc',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          color: '#0f172a',
                        }}
                      >
                        {hasPresentValue ? toLocaleNum(resolvedPresent) : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#475569' }}>
                        {isBn ? 'মোট কার্যদিবস:' : 'Working Days:'}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '62px',
                          height: '22px',
                          padding: '0 8px',
                          border: '1.25px solid #94a3b8',
                          borderRadius: '4px',
                          backgroundColor: '#f8fafc',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          color: '#0f172a',
                        }}
                      >
                        {hasTotalDaysValue ? toLocaleNum(resolvedTotalDays) : ''}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 42%: Remarks + 3 Balanced Signatures */}
            <div
              style={{
                width: '42%',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '10px 16px 12px 16px',
                backgroundColor: '#f8fafc',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              {/* Teacher Remarks Line */}
              <div>
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1e3a8a', textTransform: 'uppercase', letterSpacing: '0.3px', marginBottom: '4px' }}>
                  {isBn ? 'শ্রেণি শিক্ষকের মন্তব্য (Class Sponsor Remarks)' : 'Class Sponsor Remarks'}
                </div>
                <div
                  style={{
                    minHeight: '38px',
                    borderBottom: '1px dashed #94a3b8',
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: '#334155',
                    lineHeight: 1.35,
                    paddingBottom: '4px',
                  }}
                >
                  {teacherRemark || ''}
                </div>
              </div>

              {/* 3 Balanced Signatures */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'space-between',
                  gap: '14px',
                  marginTop: '14px',
                }}
              >
                <div style={{ flex: 1, textAlign: 'center' }}>
                  <div style={{ height: '32px' }} />
                  <div style={{ borderTop: '1.25px solid #334155', paddingTop: '4px', fontSize: '10.5px', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                    {isBn ? 'শ্রেণি শিক্ষক' : 'Class Teacher'}
                  </div>
                </div>

                <div style={{ flex: 1, textAlign: 'center' }}>
                  <div style={{ height: '32px' }} />
                  <div style={{ borderTop: '1.25px solid #334155', paddingTop: '4px', fontSize: '10.5px', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                    {isBn ? 'অভিভাবক' : 'Guardian'}
                  </div>
                </div>

                <div style={{ flex: 1.25, textAlign: 'center' }}>
                  <div
                    style={{
                      height: '32px',
                      display: 'flex',
                      alignItems: 'flex-end',
                      justifyContent: 'center',
                      marginBottom: '2px',
                    }}
                  >
                    {signatureUrl && (
                      <img
                        src={signatureUrl}
                        alt="Principal Signature"
                        crossOrigin="anonymous"
                        style={{
                          maxHeight: '30px',
                          maxWidth: '130px',
                          objectFit: 'contain',
                        }}
                      />
                    )}
                  </div>
                  <div style={{ borderTop: '1.25px solid #334155', paddingTop: '4px', fontSize: '10.5px', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                    {isBn ? 'অধ্যক্ষ / প্রধান শিক্ষক' : 'Principal / Headmaster'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
