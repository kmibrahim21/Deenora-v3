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
  const parsed = parseFloat(String(val).replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

const getOrdinalEn = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return String(n || '-');
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const getOrdinalBn = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '-';
  const bn = String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
  if (n === 1) return `${bn}ম`;
  if (n === 2) return `${bn}য়`;
  if (n === 3) return `${bn}য়`;
  if (n === 4) return `${bn}র্থ`;
  if (n === 5) return `${bn}ম`;
  if (n === 6) return `${bn}ষ্ঠ`;
  if (n === 7) return `${bn}ম`;
  if (n === 8) return `${bn}ম`;
  if (n === 9) return `${bn}ম`;
  if (n === 10) return `${bn}ম`;
  return `${bn}তম`;
};

const shortTermName = (name: string): string => {
  const clean = String(name || '').trim();
  if (!clean) return 'Term';
  if (clean.length <= 16) return clean;
  return clean
    .replace(/\bFinal\b/gi, '')
    .replace(/\bResult\b/gi, '')
    .replace(/\bExam(ination)?\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || clean;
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

  // Build normalized term structure: works seamlessly for BOTH nested Grand Finals AND single-tier Final Results
  const effectiveTerms: CompositeTermData[] = React.useMemo(() => {
    const provided = nestedMeta?.terms || student?.nestedTermBreakdown?.terms;
    if (Array.isArray(provided) && provided.length > 0) {
      return provided;
    }

    // Fallback for single-tier Final Results: render each constituent exam cleanly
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
      (student?.nestedTermBreakdown?.isNested && Array.isArray(student?.nestedTermBreakdown?.terms) && student.nestedTermBreakdown.terms.length > 0)
  );

  // Determine formula header text e.g. "1st Term 25% + 2nd Term 25% + Annual 50%"
  const formulaLabel = React.useMemo(() => {
    if (nestedMeta?.formulaLabel) return nestedMeta.formulaLabel;
    if (student?.nestedTermBreakdown?.formulaLabel) return student.nestedTermBreakdown.formulaLabel;
    if (effectiveTerms.length > 0) {
      return effectiveTerms
        .map((t) => `${shortTermName(t.shortTitle || t.title)} ${formatClean(t.weight, 1)}%`)
        .join(' + ');
    }
    return isBn ? 'চূড়ান্ত ফলাফল' : 'Final Result Summary';
  }, [nestedMeta?.formulaLabel, student?.nestedTermBreakdown?.formulaLabel, effectiveTerms, isBn]);

  // Compute total column count to dynamically adjust density so everything fits cleanly on 1 Landscape A4 page
  const totalTermSubCols = React.useMemo(() => {
    if (isNestedMode) {
      return effectiveTerms.reduce((acc, tm) => acc + tm.columns.length + 1, 0);
    }
    return effectiveTerms.reduce((acc, tm) => acc + tm.columns.length, 0);
  }, [effectiveTerms, isNestedMode]);

  const totalGrandCols = isNestedMode ? effectiveTerms.length + 2 : 1; // shares + Total + G.Total (or just G.Total)
  const totalTableCols = 1 + totalTermSubCols + totalGrandCols + 6; // Subject + terms + grand + Grade + Point + Total GP + GPA + Scale + Max No

  const isUltraDense = subjects.length >= 13 || totalTableCols >= 24;
  const isDense = !isUltraDense && (subjects.length >= 10 || totalTableCols >= 19);

  const cellPadY = isUltraDense ? '2.5px' : isDense ? '3.5px' : '4.5px';
  const cellPadX = isUltraDense ? '2px' : isDense ? '3px' : '4px';
  const tableFontSize = isUltraDense ? '8.5px' : isDense ? '9.2px' : '10px';
  const headerFontSize = isUltraDense ? '8px' : isDense ? '8.5px' : '9.2px';
  const scaleFontSize = isUltraDense ? '7px' : '7.5px';

  const resolvedClassName = className || student?.classes?.class_name || student?.class_name || '';
  const resolvedYear = academicYear || student?.academic_year || '';
  const reportTitle = React.useMemo(() => {
    const cleanTitle = String(title || '').trim();
    const base = isBn
      ? `${cleanTitle}-এর অগ্রগতি প্রতিবেদন`
      : `Progress Report for ${cleanTitle}`;
    if (resolvedYear && !cleanTitle.includes(String(resolvedYear))) {
      return `${base} — ${resolvedYear}`;
    }
    return base;
  }, [title, resolvedYear, isBn]);

  const studentRollOrId = student?.roll ?? student?.student_id_number ?? student?.id_number ?? '-';
  const studentName = student?.student_name || '-';

  // Compute Total GP across main (non-optional) subjects
  const totalGpValue = React.useMemo(() => {
    let sum = 0;
    let foundAny = false;
    subjects.forEach((sub) => {
      const det = getSubjectVal<any>(student?.subjectDetails, sub);
      if (!det) return;
      if (det.is_optional) return;
      const gp = parseFloat(String(det.grade_point ?? ''));
      if (Number.isFinite(gp)) {
        sum += gp;
        foundAny = true;
      }
    });
    if (!foundAny) return '-';
    return formatClean(sum, 2);
  }, [subjects, student?.subjectDetails]);

  // Compute term totals & final G. Total sum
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

  // Merit position formatting
  const meritNumber = Number(student?.rank ?? student?.merit_position ?? 0);
  const meritLabel =
    meritNumber > 0
      ? isBn
        ? getOrdinalBn(meritNumber)
        : getOrdinalEn(meritNumber)
      : '-';

  // Attendance values (optional auto-fill)
  const resolvedPresent =
    attendanceDays?.present ??
    student?.attendanceDays?.present ??
    '';
  const resolvedTotalDays =
    attendanceDays?.total ??
    student?.attendanceDays?.total ??
    '';

  const hasPresentValue = resolvedPresent !== '' && resolvedPresent !== null && resolvedPresent !== undefined;
  const hasTotalDaysValue = resolvedTotalDays !== '' && resolvedTotalDays !== null && resolvedTotalDays !== undefined;

  const teacherRemark = student?.smart_remarks || student?.teacher_remarks || '';
  const signatureUrl = config?.signature_url || '';
  const logoUrl = madrasah?.logo_url || '';

  const gradeScaleRows = [
    { range: '80-100', label: 'A+=5' },
    { range: '70-79', label: 'A=4' },
    { range: '60-69', label: 'A-=3.5' },
    { range: '50-59', label: 'B=3' },
    { range: '40-49', label: 'C=2' },
    { range: '33-39', label: 'D=1' },
    { range: '00-32', label: 'F=Fail' },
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

  const borderStyle = '1px solid #1e293b';
  const headerBg = '#f1f5f9';
  const subHeaderBg = '#f8fafc';

  const CheckboxItem = ({ label }: { label: string }) => (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        marginRight: '16px',
        fontSize: '10px',
        fontWeight: 600,
        color: '#0f172a',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: '12px',
          height: '12px',
          border: '1.25px solid #1e293b',
          borderRadius: '2px',
          backgroundColor: '#ffffff',
          flexShrink: 0,
        }}
      />
      {label}
    </span>
  );

  return (
    <div
      className="pdf-page-container print-container composite-progress-report"
      style={{
        width: '1123px',
        height: '794px',
        padding: '18px 22px 16px 22px',
        boxSizing: 'border-box',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily: "'SolaimanLipi', 'Noto Sans Bengali', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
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

      {/* Outer Print Frame */}
      <div
        style={{
          flex: 1,
          border: '2px solid #0f172a',
          padding: '12px 16px 10px 16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#ffffff',
        }}
      >
        {/* TOP SECTION: HEADER + ACADEMIC TABLE */}
        <div>
          {/* Institution Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1.5px solid #0f172a',
              paddingBottom: '8px',
              marginBottom: '8px',
            }}
          >
            {/* Logo Left */}
            <div style={{ width: '82px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Logo"
                  crossOrigin="anonymous"
                  style={{
                    width: '68px',
                    height: '68px',
                    objectFit: 'contain',
                    borderRadius: '8px',
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '64px',
                    height: '64px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '9px',
                    fontWeight: 700,
                    color: '#64748b',
                    textAlign: 'center',
                  }}
                >
                  LOGO
                </div>
              )}
            </div>

            {/* Centered Institution Info */}
            <div style={{ flex: 1, textAlign: 'center', padding: '0 10px' }}>
              <div
                style={{
                  fontSize: '21px',
                  fontWeight: 800,
                  color: '#0f172a',
                  lineHeight: 1.15,
                  letterSpacing: '0.2px',
                  textTransform: isBn ? 'none' : 'uppercase',
                }}
              >
                {madrasah?.name || (isBn ? 'শিক্ষা প্রতিষ্ঠান' : 'Institution Name')}
              </div>
              {madrasah?.address && (
                <div
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 500,
                    color: '#334155',
                    marginTop: '2px',
                    lineHeight: 1.25,
                  }}
                >
                  {madrasah.address}
                  {madrasah?.phone ? ` | ${isBn ? 'ফোন' : 'Phone'}: ${toLocaleNum(madrasah.phone)}` : ''}
                </div>
              )}
              <div
                style={{
                  display: 'inline-block',
                  marginTop: '4px',
                  padding: '2px 14px',
                  border: '1.25px solid #0f172a',
                  backgroundColor: headerBg,
                  fontSize: '12.5px',
                  fontWeight: 800,
                  color: '#0f172a',
                  letterSpacing: '0.2px',
                }}
              >
                {reportTitle}
              </div>
              {resolvedClassName && (
                <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f172a', marginTop: '3px' }}>
                  {isBn ? 'শ্রেণি' : 'Class'}: {resolvedClassName}
                  {student?.section_name ? `  |  ${isBn ? 'শাখা' : 'Section'}: ${student.section_name}` : ''}
                </div>
              )}
            </div>

            {/* Right Balance Spacer (or small student photo if enabled) */}
            <div style={{ width: '82px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
              {config?.modules?.student_photo === true && student?.photo_url ? (
                <img
                  src={student.photo_url}
                  alt="Student"
                  crossOrigin="anonymous"
                  style={{
                    width: '60px',
                    height: '68px',
                    objectFit: 'cover',
                    borderRadius: '4px',
                    border: '1px solid #334155',
                  }}
                />
              ) : null}
            </div>
          </div>

          {/* Student Info Sub-Header Row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '4px 10px',
              border: borderStyle,
              backgroundColor: subHeaderBg,
              marginBottom: '8px',
              fontSize: '11.5px',
              fontWeight: 700,
            }}
          >
            <div>
              <span style={{ color: '#475569', fontWeight: 600 }}>{isBn ? 'শিক্ষার্থীর নাম: ' : 'Student Name: '}</span>
              <span style={{ color: '#0f172a', fontWeight: 800 }}>{studentName}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
              {student?.father_name && (
                <div style={{ fontSize: '10.5px' }}>
                  <span style={{ color: '#475569', fontWeight: 600 }}>{isBn ? 'পিতা: ' : 'Father: '}</span>
                  <span style={{ color: '#0f172a', fontWeight: 700 }}>{student.father_name}</span>
                </div>
              )}
              <div>
                <span style={{ color: '#475569', fontWeight: 600 }}>{isBn ? 'রোল / আইডি: ' : 'ID / Roll No: '}</span>
                <span style={{ color: '#0f172a', fontWeight: 800 }}>{toLocaleNum(studentRollOrId)}</span>
              </div>
            </div>
          </div>

          {/* Section 1: Academic Report Heading */}
          <div
            style={{
              fontSize: '11.5px',
              fontWeight: 800,
              color: '#0f172a',
              marginBottom: '4px',
              letterSpacing: '0.2px',
            }}
          >
            {isBn ? '১. একাডেমিক ফলাফল (Academic Report)' : '1. Academic Report'}
          </div>

          {/* Main Full-Width Composite Bordered Table */}
          <table
            style={{
              width: '100%',
              border: borderStyle,
              fontSize: tableFontSize,
              lineHeight: 1.2,
              tableLayout: 'fixed',
            }}
          >
            <thead>
              {/* Row 1: Term Group Headers */}
              <tr style={{ backgroundColor: headerBg }}>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `${cellPadY} ${cellPadX}`,
                    textAlign: 'left',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: isUltraDense ? '13%' : '14%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'বিষয়' : 'Subject'}
                </th>

                {isNestedMode
                  ? effectiveTerms.map((tm) => (
                      <th
                        key={`grp_${tm.id}`}
                        colSpan={tm.columns.length + 1}
                        style={{
                          border: borderStyle,
                          padding: `3px ${cellPadX}`,
                          textAlign: 'center',
                          fontWeight: 800,
                          fontSize: headerFontSize,
                          verticalAlign: 'middle',
                        }}
                      >
                        {tm.title}
                      </th>
                    ))
                  : effectiveTerms.map((tm) => (
                      <th
                        key={`grp_${tm.id}`}
                        colSpan={tm.columns.length}
                        style={{
                          border: borderStyle,
                          padding: `3px ${cellPadX}`,
                          textAlign: 'center',
                          fontWeight: 800,
                          fontSize: headerFontSize,
                          verticalAlign: 'middle',
                        }}
                      >
                        {tm.shortTitle || tm.title}
                      </th>
                    ))}

                {/* Combined Weight Formula Group */}
                <th
                  colSpan={totalGrandCols}
                  style={{
                    border: borderStyle,
                    padding: `3px ${cellPadX}`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: isUltraDense ? '7.5px' : '8.2px',
                    backgroundColor: '#e2e8f0',
                    verticalAlign: 'middle',
                  }}
                >
                  {isNestedMode ? formulaLabel : isBn ? 'চূড়ান্ত' : 'Final'}
                </th>

                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 1px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: '4.1%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'গ্রেড' : 'Grade'}
                </th>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 1px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: '4%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'পয়েন্ট' : 'Point'}
                </th>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 1px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: '4.2%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'মোট GP' : 'Total GP'}
                </th>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 1px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: '4.4%',
                    verticalAlign: 'middle',
                  }}
                >
                  GPA
                </th>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 2px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: isUltraDense ? '7px' : '7.5px',
                    width: '8.2%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'নম্বর / গ্রেড স্কেল' : 'Marks / Grade Point Scale'}
                </th>
                <th
                  rowSpan={2}
                  style={{
                    border: borderStyle,
                    padding: `2px 1px`,
                    textAlign: 'center',
                    fontWeight: 800,
                    fontSize: headerFontSize,
                    width: '4.4%',
                    verticalAlign: 'middle',
                  }}
                >
                  {isBn ? 'সর্বোচ্চ' : 'Max No'}
                </th>
              </tr>

              {/* Row 2: Sub-column Headers */}
              <tr style={{ backgroundColor: subHeaderBg }}>
                {effectiveTerms.map((tm) => (
                  <React.Fragment key={`subhdr_${tm.id}`}>
                    {tm.columns.map((col) => (
                      <th
                        key={`col_${tm.id}_${col.key}`}
                        style={{
                          border: borderStyle,
                          padding: `2.5px 1px`,
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: isUltraDense ? '7px' : '7.8px',
                          verticalAlign: 'middle',
                          wordWrap: 'break-word',
                        }}
                      >
                        {col.label}
                      </th>
                    ))}
                    {isNestedMode && (
                      <th
                        style={{
                          border: borderStyle,
                          padding: `2.5px 1px`,
                          textAlign: 'center',
                          fontWeight: 800,
                          fontSize: isUltraDense ? '7.2px' : '8px',
                          backgroundColor: '#f1f5f9',
                          verticalAlign: 'middle',
                        }}
                      >
                        {isBn ? 'মোট' : 'Total'}
                      </th>
                    )}
                  </React.Fragment>
                ))}

                {/* Grand Final weight share columns */}
                {isNestedMode ? (
                  <>
                    {effectiveTerms.map((tm) => (
                      <th
                        key={`gshare_${tm.id}`}
                        style={{
                          border: borderStyle,
                          padding: `2.5px 1px`,
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: isUltraDense ? '7px' : '7.8px',
                          backgroundColor: '#f1f5f9',
                          verticalAlign: 'middle',
                        }}
                      >
                        {toLocaleNum(`${formatClean(tm.weight, 1)}%`)}
                      </th>
                    ))}
                    <th
                      style={{
                        border: borderStyle,
                        padding: `2.5px 1px`,
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: isUltraDense ? '7.2px' : '8px',
                        backgroundColor: '#e2e8f0',
                        verticalAlign: 'middle',
                      }}
                    >
                      {isBn ? 'মোট' : 'Total'}
                    </th>
                    <th
                      style={{
                        border: borderStyle,
                        padding: `2.5px 1px`,
                        textAlign: 'center',
                        fontWeight: 800,
                        fontSize: isUltraDense ? '7.2px' : '8px',
                        backgroundColor: '#e2e8f0',
                        verticalAlign: 'middle',
                      }}
                    >
                      {isBn ? 'G. মোট' : 'G. Total'}
                    </th>
                  </>
                ) : (
                  <th
                    style={{
                      border: borderStyle,
                      padding: `2.5px 1px`,
                      textAlign: 'center',
                      fontWeight: 800,
                      fontSize: isUltraDense ? '7.2px' : '8px',
                      backgroundColor: '#e2e8f0',
                      verticalAlign: 'middle',
                    }}
                  >
                    {isBn ? 'G. মোট' : 'G. Total'}
                  </th>
                )}
              </tr>
            </thead>

            <tbody>
              {subjects.map((sub, idx) => {
                const det = getSubjectVal<any>(student?.subjectDetails, sub) || {};
                const isOpt = Boolean(det?.is_optional);
                const isFail = Boolean(det?.failed) || det?.grade === 'F';
                const grandMarkRaw = det?.marks_obtained ?? student?.marks?.[sub];
                const grandMarkNum = toNum(grandMarkRaw);
                const roundedGrand = Math.round(grandMarkNum * 100) / 100;

                const weightedShareSum = isNestedMode
                  ? effectiveTerms.reduce((acc, tm) => {
                      const val = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
                      const childTot = toNum(val?.total);
                      return acc + (childTot * (tm.weight / 100));
                    }, 0)
                  : grandMarkNum;

                return (
                  <tr
                    key={`subrow_${sub}_${idx}`}
                    style={{
                      backgroundColor: idx % 2 === 1 ? '#fafafa' : '#ffffff',
                    }}
                  >
                    <td
                      style={{
                        border: borderStyle,
                        padding: `${cellPadY} ${cellPadX}`,
                        fontWeight: 700,
                        textAlign: 'left',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {sub}
                      {isOpt ? (isBn ? ' (ঐচ্ছিক)' : ' (Opt)') : ''}
                    </td>

                    {effectiveTerms.map((tm) => {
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
                                  border: borderStyle,
                                  padding: `${cellPadY} 1px`,
                                  textAlign: 'center',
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
                                border: borderStyle,
                                padding: `${cellPadY} 1px`,
                                textAlign: 'center',
                                fontWeight: 700,
                                backgroundColor: '#f8fafc',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {subVal ? toLocaleNum(formatClean(subVal.total, 2)) : '-'}
                            </td>
                          )}
                        </React.Fragment>
                      );
                    })}

                    {/* Grand Final Weighted Shares + Total + G. Total */}
                    {isNestedMode ? (
                      <>
                        {effectiveTerms.map((tm) => {
                          const subVal = getSubjectVal<CompositeTermSubjectValue>(tm.subjectValues, sub);
                          const share = Math.round(toNum(subVal?.total) * (tm.weight / 100) * 100) / 100;
                          return (
                            <td
                              key={`gs_${tm.id}_${sub}`}
                              style={{
                                border: borderStyle,
                                padding: `${cellPadY} 1px`,
                                textAlign: 'center',
                                fontWeight: 500,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {subVal ? toLocaleNum(formatClean(share, 2)) : '-'}
                            </td>
                          );
                        })}
                        <td
                          style={{
                            border: borderStyle,
                            padding: `${cellPadY} 1px`,
                            textAlign: 'center',
                            fontWeight: 700,
                            backgroundColor: '#f1f5f9',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(weightedShareSum, 2))}
                        </td>
                        <td
                          style={{
                            border: borderStyle,
                            padding: `${cellPadY} 1px`,
                            textAlign: 'center',
                            fontWeight: 800,
                            backgroundColor: '#f1f5f9',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(roundedGrand, 2))}
                        </td>
                      </>
                    ) : (
                      <td
                        style={{
                          border: borderStyle,
                          padding: `${cellPadY} 1px`,
                          textAlign: 'center',
                          fontWeight: 800,
                          backgroundColor: '#f1f5f9',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {toLocaleNum(formatClean(roundedGrand, 2))}
                      </td>
                    )}

                    {/* Grade */}
                    <td
                      style={{
                        border: borderStyle,
                        padding: `${cellPadY} 1px`,
                        textAlign: 'center',
                        fontWeight: 800,
                        textDecoration: isFail ? 'underline' : 'none',
                      }}
                    >
                      {det?.grade || '-'}
                    </td>

                    {/* Point */}
                    <td
                      style={{
                        border: borderStyle,
                        padding: `${cellPadY} 1px`,
                        textAlign: 'center',
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {det?.grade_point ? toLocaleNum(formatClean(det.grade_point, 2)) : '-'}
                    </td>

                    {/* Spanned Summary Columns (Total GP, GPA, Grading Scale) */}
                    {idx === 0 && (
                      <>
                        <td
                          rowSpan={subjects.length}
                          style={{
                            border: borderStyle,
                            padding: '4px 2px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            fontWeight: 800,
                            fontSize: '11px',
                            backgroundColor: '#ffffff',
                          }}
                        >
                          {toLocaleNum(totalGpValue)}
                        </td>
                        <td
                          rowSpan={subjects.length}
                          style={{
                            border: borderStyle,
                            padding: '4px 2px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            fontWeight: 800,
                            backgroundColor: '#ffffff',
                          }}
                        >
                          <div style={{ fontSize: '12px', lineHeight: 1.15 }}>{toLocaleNum(student?.gpa ?? '-')}</div>
                          <div
                            style={{
                              fontSize: '10px',
                              marginTop: '3px',
                              paddingTop: '2px',
                              borderTop: '1px solid #cbd5e1',
                              fontWeight: 800,
                            }}
                          >
                            {student?.grade || '-'}
                          </div>
                        </td>
                        <td
                          rowSpan={subjects.length}
                          style={{
                            border: borderStyle,
                            padding: '2px 3px',
                            verticalAlign: 'middle',
                            backgroundColor: '#ffffff',
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', fontSize: scaleFontSize, lineHeight: 1.2 }}>
                            {gradeScaleRows.map((gs) => (
                              <div
                                key={gs.range}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                <span>{gs.range}</span>
                                <span style={{ fontWeight: 700 }}>{gs.label}</span>
                              </div>
                            ))}
                          </div>
                        </td>
                      </>
                    )}

                    {/* Max No */}
                    <td
                      style={{
                        border: borderStyle,
                        padding: `${cellPadY} 1px`,
                        textAlign: 'center',
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {getMaxNo(sub)}
                    </td>
                  </tr>
                );
              })}

              {/* Bottom Total Row */}
              <tr style={{ backgroundColor: headerBg, fontWeight: 800 }}>
                <td
                  style={{
                    border: borderStyle,
                    padding: `4px ${cellPadX}`,
                    textAlign: 'left',
                    fontSize: tableFontSize,
                    fontWeight: 800,
                  }}
                >
                  {isBn ? 'মোট নম্বর =' : 'Total Marks ='}
                </td>

                {effectiveTerms.map((tm, tIdx) => (
                  <React.Fragment key={`tot_${tm.id}`}>
                    {tm.columns.length > 0 && isNestedMode ? (
                      <>
                        <td
                          colSpan={tm.columns.length}
                          style={{
                            border: borderStyle,
                            padding: '4px 2px',
                            textAlign: 'right',
                            fontSize: '8px',
                            color: '#475569',
                          }}
                        >
                          {isBn ? 'মোট:' : 'Tot:'}
                        </td>
                        <td
                          style={{
                            border: borderStyle,
                            padding: '4px 1px',
                            textAlign: 'center',
                            fontSize: tableFontSize,
                            fontWeight: 800,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {toLocaleNum(formatClean(termTotalsSum[tIdx], 2))}
                        </td>
                      </>
                    ) : (
                      <td
                        colSpan={tm.columns.length}
                        style={{
                          border: borderStyle,
                          padding: '4px 1px',
                          textAlign: 'center',
                          fontSize: tableFontSize,
                          fontWeight: 800,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {toLocaleNum(formatClean(termTotalsSum[tIdx], 2))}
                      </td>
                    )}
                  </React.Fragment>
                ))}

                {isNestedMode ? (
                  <>
                    <td
                      colSpan={effectiveTerms.length + 1}
                      style={{
                        border: borderStyle,
                        padding: '4px 3px',
                        textAlign: 'right',
                        fontSize: '8.5px',
                        backgroundColor: '#e2e8f0',
                      }}
                    >
                      {isBn ? 'সর্বমোট:' : 'Grand:'}
                    </td>
                    <td
                      style={{
                        border: borderStyle,
                        padding: '4px 1px',
                        textAlign: 'center',
                        fontSize: '10px',
                        fontWeight: 800,
                        backgroundColor: '#e2e8f0',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {toLocaleNum(formatClean(grandTotalSum, 2))}
                    </td>
                  </>
                ) : (
                  <td
                    style={{
                      border: borderStyle,
                      padding: '4px 1px',
                      textAlign: 'center',
                      fontSize: '10px',
                      fontWeight: 800,
                      backgroundColor: '#e2e8f0',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {toLocaleNum(formatClean(grandTotalSum, 2))}
                  </td>
                )}

                <td
                  colSpan={6}
                  style={{
                    border: borderStyle,
                    padding: '4px 8px',
                    textAlign: 'center',
                    fontSize: '10.5px',
                    fontWeight: 800,
                    backgroundColor: '#e2e8f0',
                  }}
                >
                  {isBn ? `মেধাক্রম: ${meritLabel}` : `Merit Position: ${meritLabel}`}
                  {student?.total_full_marks
                    ? `  (${toLocaleNum(formatClean(grandTotalSum, 2))} / ${toLocaleNum(formatClean(student.total_full_marks, 1))})`
                    : ''}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* BOTTOM SECTION: 2. SBA & SIGNATURES */}
        <div style={{ marginTop: '8px' }}>
          <div
            style={{
              fontSize: '11px',
              fontWeight: 800,
              color: '#0f172a',
              marginBottom: '4px',
            }}
          >
            {isBn ? '২. SBA (ধারাবাহিক মূল্যায়ন)' : '2. SBA'}
          </div>

          <table style={{ width: '100%', border: borderStyle, fontSize: '10px' }}>
            <tbody>
              <tr>
                <td
                  style={{
                    border: borderStyle,
                    padding: '4px 8px',
                    width: '50%',
                    verticalAlign: 'middle',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                    <span style={{ fontWeight: 700, whiteSpace: 'nowrap', marginRight: '10px' }}>
                      {isBn ? 'ক. সামাজিক ও নৈতিক মূল্যবোধ:' : 'a. Social & Moral Values:'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <CheckboxItem label={isBn ? 'উত্তম' : 'Excellent'} />
                      <CheckboxItem label={isBn ? 'ভালো' : 'Good'} />
                      <CheckboxItem label={isBn ? 'উন্নয়ন প্রয়োজন' : 'Needs Improvement'} />
                    </div>
                  </div>
                </td>
                <td
                  style={{
                    border: borderStyle,
                    padding: '4px 8px',
                    width: '50%',
                    verticalAlign: 'middle',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                    <span style={{ fontWeight: 700, whiteSpace: 'nowrap', marginRight: '10px' }}>
                      {isBn ? 'খ. সহ-পাঠ্যক্রমিক কার্যক্রম:' : 'b. Co-curricular Activities:'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <CheckboxItem label={isBn ? 'উত্তম' : 'Excellent'} />
                      <CheckboxItem label={isBn ? 'ভালো' : 'Good'} />
                      <CheckboxItem label={isBn ? 'উন্নয়ন প্রয়োজন' : 'Needs Improvement'} />
                    </div>
                  </div>
                </td>
              </tr>
              <tr>
                <td
                  style={{
                    border: borderStyle,
                    padding: '4px 8px',
                    verticalAlign: 'middle',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                    <span style={{ fontWeight: 700, whiteSpace: 'nowrap', marginRight: '10px' }}>
                      {isBn ? 'গ. শ্রেণিকক্ষের আচরণ:' : 'c. Class Room Behavior:'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <CheckboxItem label={isBn ? 'উত্তম' : 'Excellent'} />
                      <CheckboxItem label={isBn ? 'ভালো' : 'Good'} />
                      <CheckboxItem label={isBn ? 'উন্নয়ন প্রয়োজন' : 'Needs Improvement'} />
                    </div>
                  </div>
                </td>
                <td
                  style={{
                    border: borderStyle,
                    padding: '4px 8px',
                    verticalAlign: 'middle',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 700 }}>
                      {isBn ? 'ঘ. শ্রেণি উপস্থিতি:' : 'd. Class Attendance:'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '9.5px', fontWeight: 600 }}>{isBn ? 'উপস্থিত:' : 'Present:'}</span>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            minWidth: '52px',
                            height: '19px',
                            padding: '0 6px',
                            border: '1.25px solid #1e293b',
                            fontWeight: 800,
                            fontSize: '10px',
                          }}
                        >
                          {hasPresentValue ? toLocaleNum(resolvedPresent) : ''}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '9.5px', fontWeight: 600 }}>
                          {isBn ? 'মোট কার্যদিবস:' : 'Total Working Days:'}
                        </span>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            minWidth: '52px',
                            height: '19px',
                            padding: '0 6px',
                            border: '1.25px solid #1e293b',
                            fontWeight: 800,
                            fontSize: '10px',
                          }}
                        >
                          {hasTotalDaysValue ? toLocaleNum(resolvedTotalDays) : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Remarks & Signatures Row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              marginTop: '14px',
              paddingTop: '4px',
            }}
          >
            {/* Left: Class Sponsor + Remarks */}
            <div style={{ width: '58%' }}>
              <div
                style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  color: '#334155',
                  marginBottom: '12px',
                  borderBottom: '1px dotted #64748b',
                  paddingBottom: '2px',
                  minHeight: '16px',
                }}
              >
                <span style={{ color: '#0f172a', fontWeight: 800 }}>
                  {isBn ? 'মন্তব্য: ' : 'Remarks: '}
                </span>
                <span style={{ fontWeight: 500 }}>
                  {teacherRemark || ''}
                </span>
              </div>
              <div style={{ width: '200px', textAlign: 'center' }}>
                <div style={{ borderTop: '1.25px solid #0f172a', paddingTop: '3px', fontSize: '10.5px', fontWeight: 800 }}>
                  {isBn ? 'শ্রেণি শিক্ষক (Class Sponsor)' : 'Class Sponsor'}
                </div>
              </div>
            </div>

            {/* Right: Principal Signature */}
            <div style={{ width: '220px', textAlign: 'center' }}>
              <div
                style={{
                  height: '38px',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'center',
                  marginBottom: '2px',
                }}
              >
                {signatureUrl ? (
                  <img
                    src={signatureUrl}
                    alt="Principal Signature"
                    crossOrigin="anonymous"
                    style={{
                      maxHeight: '36px',
                      maxWidth: '170px',
                      objectFit: 'contain',
                    }}
                  />
                ) : null}
              </div>
              <div style={{ borderTop: '1.25px solid #0f172a', paddingTop: '3px', fontSize: '10.5px', fontWeight: 800 }}>
                {isBn ? 'অধ্যক্ষ / প্রধান শিক্ষক (Principal)' : 'Principal'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
