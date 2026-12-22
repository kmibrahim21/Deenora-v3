import React from 'react';

interface FinalResultProps {
  title: string;
  className: string;
  subjects: string[];
  students: any[];
  madrasah: any;
  lang: 'en' | 'bn';
  includeBreakdown?: boolean;
  classId?: string;
}

export const FinalResultTemplate: React.FC<FinalResultProps> = ({ title, className, subjects, students, madrasah, lang, includeBreakdown = false, classId }) => {
  const isBangla = lang === 'bn';
  const toBnNum = (n: number | string) => isBangla ? String(n).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(n);
  const config = React.useMemo(() => {
    let cfg = madrasah?.config_json || {};
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; }
    }
    return cfg;
  }, [madrasah?.config_json]);

  const targetClassId = classId || students?.[0]?.class_id;
  const classEngine = targetClassId ? config?.class_result_engines?.[targetClassId] : undefined;

  let isBefaq = false;
  if (classEngine) {
    isBefaq = classEngine === 'befaq';
  } else if (madrasah?.institution_type === 'school') {
    isBefaq = false;
  } else {
    const instCfg = config?.result_engine || config?.result_system;
    isBefaq = instCfg === 'befaq' || (!instCfg && madrasah?.institution_type !== 'school');
  }

  const formatCleanNumber = (val: number | string | undefined | null): string => {
    if (val === undefined || val === null || val === '') return '';
    const str = String(val).trim();
    const num = typeof val === 'number' ? val : parseFloat(str.replace(/[^0-9.-]/g, ''));
    if (isNaN(num)) return str;
    const rounded = Math.round(num * 100) / 100;
    if (rounded % 1 === 0) return String(Math.round(rounded));
    return Number(rounded.toFixed(2)).toString();
  };

  const formatGpaValue = (val: number | string | undefined | null): string => {
    if (val === undefined || val === null || val === '') return '-';
    const str = String(val).trim();
    const num = typeof val === 'number' ? val : parseFloat(str.replace(/[^0-9.-]/g, ''));
    if (isNaN(num)) return str;
    if (isBefaq) {
      const clean = formatCleanNumber(num);
      return clean !== '' ? `${toBnNum(clean)}%` : '-';
    }
    return toBnNum(num.toFixed(2));
  };

  const t = {
    class: isBangla ? 'শ্রেণি' : 'Class',
    rank: isBangla ? 'মেধা' : 'Merit',
    roll: isBangla ? 'রোল' : 'Roll',
    name: isBangla ? 'শিক্ষার্থীর নাম' : 'Student Name',
    total: isBangla ? 'মোট' : 'Total',
    grade: isBefaq ? (isBangla ? 'বিভাগ' : 'Division') : (isBangla ? 'গ্রেড' : 'Grade'),
    gpa: isBefaq ? (isBangla ? 'গড়' : 'Avg') : (isBangla ? 'জিপিএ' : 'GPA'),
    attendance: isBangla ? 'উপস্থিতি' : 'Att.',
    date: isBangla ? 'তারিখ' : 'Date',
    examController: isBangla ? 'পরীক্ষা নিয়ন্ত্রক' : 'Exam Controller',
    principal: isBangla ? 'প্রতিষ্ঠান প্রধান' : 'Principal',
    page: isBangla ? 'পৃষ্ঠা' : 'Page',
    termLegend: isBangla ? 'টার্ম পরিচিতি' : 'Term Key'
  };

  // Extract full ordered term definitions once for top header legend & sub-column headers
  const termLegendItems = React.useMemo(() => {
    if (!includeBreakdown) return [] as Array<{ code: string; examName: string; weight: number | string }>;
    let best: Array<{ code: string; examName: string; weight: number | string }> = [];
    for (const std of students || []) {
      const bd = std?.termBreakdown;
      if (!bd || typeof bd !== 'object') continue;
      for (const sub of subjects || []) {
        const list = bd[sub];
        if (Array.isArray(list) && list.length > best.length) {
          best = list.map((tb: any, idx: number) => ({
            code: `T${idx + 1}`,
            examName: String(tb?.examName || `Term ${idx + 1}`),
            weight: tb?.weight ?? ''
          }));
        }
      }
    }
    return best;
  }, [includeBreakdown, students, subjects]);

  const hasTermBreakdown = includeBreakdown && termLegendItems.length > 0;
  const termCount = termLegendItems.length;
  const subColsPerSubject = termCount + 1;
  const totalSubCols = hasTermBreakdown ? subjects.length * subColsPerSubject : subjects.length;

  const subjectCount = subjects.length;
  const isDense = subjectCount >= 9 || (hasTermBreakdown && totalSubCols >= 24);
  const isUltraDense = subjectCount >= 12 || (hasTermBreakdown && totalSubCols >= 36);

  // Because each student row is now a single clean horizontal line, fit 14–15 rows per page comfortably
  const ROWS_PER_PAGE = hasTermBreakdown
    ? (isDense ? 14 : 15)
    : 15;
  const totalPages = Math.ceil(students.length / ROWS_PER_PAGE) || 1;

  // Deterministic pixel widths for fixed columns so table-fixed strictly fits 100% of page width
  const colWidths = {
    roll: isUltraDense ? 28 : isDense ? 32 : 40,
    name: isUltraDense ? 82 : isDense ? 96 : 122,
    total: isUltraDense ? 40 : isDense ? 44 : 52,
    grade: isBefaq ? (isDense ? 48 : 58) : (isUltraDense ? 30 : 36),
    gpa: isBefaq ? 44 : (isUltraDense ? 36 : 42),
    attendance: isUltraDense ? 36 : isDense ? 40 : 48,
    rank: isUltraDense ? 32 : isDense ? 36 : 42,
  };

  // Helper to match a term entry safely without shifting columns when a term is absent
  const getTermEntry = (std: any, sub: string, term: { examName: string; weight: number | string }, idx: number) => {
    const list = std?.termBreakdown?.[sub];
    if (!Array.isArray(list) || list.length === 0) return null;
    const exact = list.find(
      (tb: any) =>
        String(tb?.examName || '').trim() === term.examName.trim() &&
        String(tb?.weight ?? '') === String(term.weight ?? '')
    );
    if (exact) return exact;
    if (list.length === termLegendItems.length) return list[idx] || null;
    const byName = list.find((tb: any) => String(tb?.examName || '').trim() === term.examName.trim());
    return byName || null;
  };

  return (
    <>
      <style>{`
        @font-face {
          font-family: 'SolaimanLipi';
          src: url('https://cdn.jsdelivr.net/gh/maateen/bangla-web-fonts@main/fonts/solaiman-lipi/solaimanlipi-normal-v1.0.ttf') format('truetype');
          font-weight: normal;
          font-style: normal;
          font-display: swap;
        }
        @font-face {
          font-family: 'SolaimanLipi';
          src: url('https://cdn.jsdelivr.net/gh/maateen/bangla-web-fonts@main/fonts/solaiman-lipi/solaimanlipi-bold-v1.0.ttf') format('truetype');
          font-weight: bold;
          font-style: normal;
          font-display: swap;
        }
        .font-solaiman, .font-solaiman * {
          font-family: 'SolaimanLipi', 'Noto Sans Bengali', sans-serif !important;
        }
      `}</style>
      {Array.from({ length: totalPages }).map((_, pageIndex) => {
        const pageData = students.slice(pageIndex * ROWS_PER_PAGE, (pageIndex + 1) * ROWS_PER_PAGE);
        
        return (
          <div
            key={pageIndex}
            className="page-container relative font-solaiman"
            style={{
              width: '1123px',
              height: '794px',
              padding: isDense ? '18px 16px 62px 16px' : '24px 24px 66px 24px',
              backgroundColor: '#fff',
              color: '#000',
              fontFamily: isBangla ? "'SolaimanLipi', 'Noto Sans Bengali', sans-serif" : 'system-ui, sans-serif',
              position: 'relative',
              boxSizing: 'border-box',
              overflow: 'hidden',
              border: isDense ? '6px solid #f1f5f9' : '8px solid #f1f5f9'
            }}
          >
            {/* Header */}
            <div className={`text-center ${isDense ? 'mb-2 pb-2' : 'mb-3 pb-2.5'} border-b-2 border-slate-900`}>
              <h1 className={`${isDense ? 'text-2xl' : 'text-3xl'} font-black text-slate-900 mb-0.5 uppercase tracking-tight leading-snug`}>{madrasah.name}</h1>
              <div className={`${isDense ? 'text-base' : 'text-lg'} font-bold text-[#2563EB] mb-0.5`}>{title} {includeBreakdown ? (isBangla ? '(টার্মভিত্তিক বিস্তৃত)' : '(Term Breakdown)') : ''}</div>
              <div className="flex justify-center items-center flex-wrap gap-5 text-xs font-bold uppercase tracking-wider text-slate-900">
                <span>{t.class}: {className}</span>
                <span>{t.date}: {new Date().toLocaleDateString(isBangla ? 'bn-BD' : 'en-US')}</span>
              </div>
              {hasTermBreakdown && (
                <div className="mt-1.5 inline-flex items-center flex-wrap justify-center gap-x-2.5 gap-y-0.5 px-3.5 py-1 rounded-full bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-800">
                  {termLegendItems.map((item, idx) => (
                    <React.Fragment key={`${item.code}-${idx}`}>
                      {idx > 0 && <span className="text-slate-400">•</span>}
                      <span className="whitespace-nowrap">
                        {item.examName} <span className="text-blue-700 font-black">({toBnNum(item.weight)}%)</span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
            
            {/* Table */}
            <div className="overflow-hidden rounded-sm border border-slate-300 shadow-sm relative z-10 bg-white">
              <table className="w-full table-fixed border-collapse text-[10px]">
                <colgroup>
                  <col style={{ width: `${colWidths.roll}px` }} />
                  <col style={{ width: `${colWidths.name}px` }} />
                  {hasTermBreakdown ? (
                    subjects.map((s) => (
                      <React.Fragment key={s}>
                        {termLegendItems.map((_, ti) => (
                          <col key={`${s}-t${ti}`} />
                        ))}
                        <col key={`${s}-tot`} />
                      </React.Fragment>
                    ))
                  ) : (
                    subjects.map((s) => <col key={s} />)
                  )}
                  <col style={{ width: `${colWidths.total}px` }} />
                  <col style={{ width: `${colWidths.grade}px` }} />
                  <col style={{ width: `${colWidths.gpa}px` }} />
                  <col style={{ width: `${colWidths.attendance}px` }} />
                  <col style={{ width: `${colWidths.rank}px` }} />
                </colgroup>
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black border-r border-slate-700 text-[9.5px] align-middle">{t.roll}</th>
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-1.5 py-1.5 text-left font-black border-r border-slate-700 text-[9.5px] align-middle">{t.name}</th>
                    {subjects.map((s) => (
                      <th
                        key={s}
                        colSpan={hasTermBreakdown ? subColsPerSubject : 1}
                        className={`px-0.5 ${hasTermBreakdown ? 'py-1 border-b border-slate-700' : 'py-1.5'} text-center ${hasTermBreakdown ? 'border-r-2 border-slate-500' : 'border-r border-slate-700'} align-middle overflow-hidden`}
                      >
                        <div className={`mx-auto font-black uppercase leading-tight break-words whitespace-normal text-center ${
                          isUltraDense ? 'text-[7px]' : isDense ? 'text-[7.5px]' : 'text-[8.5px]'
                        }`}>
                          {s}
                        </div>
                      </th>
                    ))}
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black border-r border-slate-700 bg-slate-800 text-[9.5px] align-middle">{t.total}</th>
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black border-r border-slate-700 bg-slate-800 text-[9.5px] align-middle">{t.grade}</th>
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black border-r border-slate-700 bg-slate-800 text-[9.5px] align-middle">{t.gpa}</th>
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black border-r border-slate-700 bg-amber-900 text-[8.5px] leading-tight align-middle">{t.attendance}</th>
                    <th rowSpan={hasTermBreakdown ? 2 : 1} className="px-0.5 py-1.5 text-center font-black bg-slate-800 text-[9.5px] align-middle">{t.rank}</th>
                  </tr>
                  {hasTermBreakdown && (
                    <tr className="bg-slate-800 text-slate-100">
                      {subjects.map((s) => (
                        <React.Fragment key={`${s}-subhdr`}>
                          {termLegendItems.map((term, ti) => (
                            <th
                              key={`${s}-w-${ti}`}
                              className={`px-0 py-1 text-center font-bold border-r border-slate-700 whitespace-nowrap ${
                                isUltraDense ? 'text-[6.5px]' : isDense ? 'text-[7px]' : 'text-[8px]'
                              }`}
                            >
                              {toBnNum(term.weight)}%
                            </th>
                          ))}
                          <th
                            className={`px-0 py-1 text-center font-black bg-blue-900/90 text-white border-r-2 border-slate-500 whitespace-nowrap ${
                              isUltraDense ? 'text-[6.5px]' : isDense ? 'text-[7px]' : 'text-[8px]'
                            }`}
                          >
                            {isBangla ? 'মোট' : 'Tot'}
                          </th>
                        </React.Fragment>
                      ))}
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pageData.map((std, idx) => (
                    <tr key={std.id || idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}>
                      <td className={`px-0.5 ${hasTermBreakdown ? 'py-1.5' : 'py-1'} text-center font-mono font-bold text-slate-900 border-r border-slate-200 ${isUltraDense ? 'text-[10px]' : isDense ? 'text-[10.5px]' : 'text-[12px]'}`}>
                        {std.roll ? toBnNum(std.roll) : '-'}
                      </td>
                      <td className={`px-1.5 ${hasTermBreakdown ? 'py-1.5' : 'py-1'} font-bold text-slate-900 border-r border-slate-200 break-words leading-tight ${isUltraDense ? 'text-[9.5px]' : isDense ? 'text-[10px]' : 'text-[11px]'}`}>
                        {std.student_name}
                      </td>
                      {hasTermBreakdown ? (
                        subjects.map((sub) => (
                          <React.Fragment key={`${std.id || idx}-${sub}`}>
                            {termLegendItems.map((term, ti) => {
                              const tb = getTermEntry(std, sub, term, ti);
                              const cleanMark = tb ? formatCleanNumber(tb.weightedMark) : '';
                              return (
                                <td
                                  key={`${sub}-m-${ti}`}
                                  className={`px-0 py-1.5 text-center font-mono font-medium text-slate-700 border-r border-slate-200 align-middle whitespace-nowrap ${
                                    isUltraDense ? 'text-[7.5px]' : isDense ? 'text-[8.5px]' : 'text-[9.5px]'
                                  }`}
                                >
                                  {cleanMark !== '' ? cleanMark : '-'}
                                </td>
                              );
                            })}
                            <td
                              className={`px-0 py-1.5 text-center font-mono font-black text-blue-900 bg-blue-50/40 border-r-2 border-slate-300 align-middle whitespace-nowrap ${
                                isUltraDense ? 'text-[8px]' : isDense ? 'text-[9px]' : 'text-[10px]'
                              }`}
                            >
                              {formatCleanNumber(std.marks?.[sub]) || '-'}
                            </td>
                          </React.Fragment>
                        ))
                      ) : (
                        subjects.map(sub => (
                          <td key={sub} className={`${isDense ? 'px-1 py-0.5' : 'px-1.5 py-1'} text-center font-mono text-slate-900 border-r border-slate-200 align-middle overflow-hidden`}>
                            <span className={`${isDense ? 'text-[11px]' : 'text-[12.5px]'} font-bold whitespace-nowrap`}>
                              {formatCleanNumber(std.marks?.[sub]) || '-'}
                            </span>
                          </td>
                        ))
                      )}
                      <td className={`px-0.5 py-1.5 text-center font-mono font-bold text-blue-900 border-r border-slate-200 bg-blue-50/30 ${isUltraDense ? 'text-[9.5px]' : isDense ? 'text-[10.5px]' : 'text-[12px]'} whitespace-nowrap`}>
                        {toBnNum(formatCleanNumber(std.total))}
                      </td>
                      <td className={`px-0.5 py-1.5 text-center font-black border-r border-slate-200 bg-slate-50/30 ${isUltraDense ? 'text-[10px]' : isDense ? 'text-[11px]' : 'text-[12px]'} whitespace-nowrap ${std.grade === 'F' || std.grade === 'রাসিব' ? 'text-red-700' : 'text-emerald-800'}`}>
                        {std.grade}
                      </td>
                      <td className={`px-0.5 py-1.5 text-center font-mono font-bold text-slate-900 border-r border-slate-200 bg-slate-50/30 ${isUltraDense ? 'text-[9.5px]' : isDense ? 'text-[10.5px]' : 'text-[12px]'} whitespace-nowrap`}>
                        {formatGpaValue(std.gpa)}
                      </td>
                      <td className={`px-0.5 py-1.5 text-center font-mono font-bold text-amber-900 border-r border-slate-200 bg-amber-50/30 ${isUltraDense ? 'text-[9px]' : isDense ? 'text-[10px]' : 'text-[11px]'} whitespace-nowrap`}>
                        {std.attendance ? (isBangla ? toBnNum(std.attendance) : std.attendance) : '-'}
                      </td>
                      <td className={`px-0.5 py-1.5 text-center font-black text-[#2563EB] bg-blue-50/20 ${isUltraDense ? 'text-[10px]' : isDense ? 'text-[11px]' : 'text-[12px]'} whitespace-nowrap`}>
                        #{toBnNum(std.rank)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer */}
            <div className="absolute bottom-3.5 left-6 right-6 flex justify-between items-end px-2 z-10">
              <div className="text-[10px] font-black text-slate-400">
                {t.page} {toBnNum(pageIndex + 1)} / {toBnNum(totalPages)}
              </div>

              <div className="flex gap-12 items-end">
                <div className="text-center flex flex-col items-center">
                  <div className="w-32 border-t border-slate-400 pt-1">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">{t.examController}</div>
                  </div>
                </div>
                <div className="text-center flex flex-col items-center">
                  <div className="flex items-center justify-center relative mb-1 w-32" style={{ height: `${config.signature_height || 30}px` }}>
                      {config.signature_url && (
                          <img src={config.signature_url} style={{ height: `${config.signature_height || 30}px` }} className="object-contain mix-blend-multiply absolute bottom-0" alt="Sig" crossOrigin="anonymous" />
                      )}
                  </div>
                  <div className="w-32 border-t border-slate-400 pt-1">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">{t.principal}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
};
