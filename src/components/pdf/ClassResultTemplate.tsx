import React from 'react';

interface ClassResultProps {
  exam: any;
  subjects: any[];
  students: any[];
  marksData: any;
  madrasah: any;
  lang: 'en' | 'bn';
}

export const ClassResultTemplate: React.FC<ClassResultProps> = ({ exam, subjects, students, marksData, madrasah, lang }) => {
  const isBangla = lang === 'bn';
  const config = React.useMemo(() => {
    let cfg = madrasah?.config_json || {};
    if (typeof cfg === 'string') {
      try {
        cfg = JSON.parse(cfg);
      } catch (e) {
        cfg = {};
      }
    }
    return cfg;
  }, [madrasah?.config_json]);

  const { isBefaq, isHighSchool } = React.useMemo(() => {
    const classId = exam?.class_id || exam?.marhala_id;
    const classEngine = classId ? config?.class_result_engines?.[classId] : undefined;

    let befaq = false;
    let highSchool = false;

    if (exam?.result_engine) {
      befaq = exam.result_engine === 'befaq';
      highSchool = exam.result_engine === 'high_school';
    } else if (exam?.is_befaq === true) {
      befaq = true;
      highSchool = false;
    } else if (exam?.is_befaq === false) {
      befaq = false;
      highSchool = classEngine === 'high_school';
    } else if (classEngine) {
      befaq = classEngine === 'befaq';
      highSchool = classEngine === 'high_school';
    } else if (exam?.marhala_id !== undefined && !exam?.class_id) {
      befaq = true;
      highSchool = false;
    } else if (madrasah?.institution_type === 'school') {
      befaq = false;
      highSchool = config?.result_system === 'high_school' || config?.result_engine === 'high_school';
    } else {
      const instCfg = config?.result_engine || config?.result_system;
      befaq = instCfg === 'befaq';
      highSchool = instCfg === 'high_school';
      if (!instCfg && madrasah?.institution_type !== 'school') {
        befaq = true;
      }
    }
    return { isBefaq: befaq, isHighSchool: highSchool };
  }, [config, exam, madrasah?.institution_type]);

  const formatCleanNumber = (val: number | string | undefined | null): string => {
    if (val === undefined || val === null || val === '') return '';
    const str = String(val).trim();
    const num = typeof val === 'number' ? val : parseFloat(str.replace(/[^0-9.-]/g, ''));
    if (isNaN(num)) return str;
    const rounded = Math.round(num * 10) / 10;
    return rounded % 1 === 0 ? String(Math.round(rounded)) : rounded.toFixed(1);
  };

  const formatGpa = (val: number | string | undefined | null): string => {
    if (val === undefined || val === null || val === '') return '0.00';
    const str = String(val).trim();
    if (str.includes('%')) return str;
    const normalized = str.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    const num = typeof val === 'number' ? val : parseFloat(normalized.replace(/[^0-9.-]/g, ''));
    if (isNaN(num)) return str;
    return num.toFixed(2);
  };

  const t = {
    title: isBangla ? 'শ্রেণি ভিত্তিক ফলাফল বিবরণী' : 'Class Result Summary',
    rank: isBangla ? 'মেধা স্থান' : 'Merit Position',
    roll: isBangla ? 'রোল' : 'Roll',
    name: isBangla ? 'শিক্ষার্থীর নাম' : 'Student Name',
    total: isBangla ? 'মোট' : 'Total',
    avg: isBangla ? 'গড়' : 'Avg',
    gpa: isBangla ? 'জিপিএ' : 'GPA',
    grade: isBefaq ? (isBangla ? 'বিভাগ' : 'Division') : (isBangla ? 'গ্রেড' : 'Grade'),
    exam: isBangla ? 'পরীক্ষা' : 'Exam',
    date: isBangla ? 'তারিখ' : 'Date',
    examController: isBangla ? 'পরীক্ষা নিয়ন্ত্রক' : 'Exam Controller',
    principal: isBangla ? 'প্রতিষ্ঠান প্রধান' : 'Principal',
    signature: isBangla ? 'স্বাক্ষর' : 'Signature'
  };

  const toBnNum = (n: number | string) => isBangla ? String(n).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(n);

  const visibleSubjects = React.useMemo(
    () => subjects.filter(s => isBefaq || !s.pair_with_id),
    [subjects, isBefaq]
  );
  const subjectHeaderSizeClass = visibleSubjects.length > 10 ? 'text-[9.5px]' : 'text-[10.5px]';
  const cellFontClass = visibleSubjects.length > 12 ? 'text-[13.5px]' : 'text-[14.5px]';

  const ROWS_PER_PAGE = 15;
  const totalPages = Math.ceil(students.length / ROWS_PER_PAGE) || 1;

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
          <div key={pageIndex} className="page-container font-solaiman" style={{ width: '1123px', height: '794px', backgroundColor: '#fff', color: '#000', fontFamily: isBangla ? "'SolaimanLipi', 'Noto Sans Bengali', sans-serif" : 'system-ui, sans-serif', position: 'relative', boxSizing: 'border-box', overflow: 'hidden' }}>
            {/* Watermark */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.02] -rotate-12 select-none px-20">
              <h1 className="text-[8rem] font-black uppercase tracking-[0.2em] text-center leading-tight">{madrasah.name}</h1>
            </div>

            <div className="relative z-10 flex flex-col h-full px-4 py-3">
              <div className="flex-1">
                {/* Header */}
                <div className="text-center mb-2 px-6">
                  <h1 className="text-[26px] font-black text-slate-900 mb-0 uppercase tracking-tight leading-tight">{madrasah.name}</h1>
                  <div className="inline-flex items-center gap-3 mb-1">
                      <div className="h-[1px] w-12 bg-slate-300"></div>
                      <div className="px-6 py-0.5 bg-blue-700 rounded-full text-[11px] font-black uppercase tracking-[0.2em] text-white shadow-sm">
                          {t.title}
                      </div>
                      <div className="h-[1px] w-12 bg-slate-300"></div>
                  </div>
                  <div className="flex justify-center gap-10 text-[10.5px] font-black uppercase tracking-[0.15em] text-slate-800">
                    <div className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-blue-500 rounded-full"></span>
                        <span>{t.exam}: {exam.exam_name}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-purple-500 rounded-full"></span>
                        <span>{isBangla ? 'শ্রেণি' : 'Class'}: {exam.classes?.class_name || exam.class_id || ''}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
                        <span>{t.date}: {new Date().toLocaleDateString(isBangla ? 'bn-BD' : 'en-US')}</span>
                    </div>
                  </div>
                </div>
                
                {/* Table */}
                <div className="overflow-hidden rounded-sm border border-slate-300 bg-white">
                  <table className="w-full border-collapse text-[12.5px] table-fixed">
                    <thead>
                      <tr className="bg-[#1E3A8A] text-white text-[11px]">
                        <th className="px-1 py-1.5 text-left font-black uppercase border-r border-white/10 w-12 text-[11px]">{t.roll}</th>
                        <th className={`px-2 py-1.5 text-left font-black uppercase border-r border-white/10 text-[11px] ${visibleSubjects.length <= 7 ? 'w-[240px]' : visibleSubjects.length <= 10 ? 'w-[210px]' : 'w-[180px]'}`}>{t.name}</th>
                        {visibleSubjects.map(s => {
                          return (
                            <th key={s.id} className="px-0.5 py-1.5 text-center border-r border-white/10">
                              <div className={`mx-auto font-black uppercase tracking-tight ${subjectHeaderSizeClass} max-w-[92px] leading-tight break-words whitespace-normal text-center`}>
                                {s.subject_name}
                                {isHighSchool && (
                                  <div className="flex justify-center gap-0.5 mt-0.5 opacity-70 text-[5px]">
                                    <span>C</span><span>M</span><span>P</span>
                                  </div>
                                )}
                              </div>
                            </th>
                          );
                        })}
                        <th className="px-1 py-1.5 text-center font-black uppercase border-r border-white/10 bg-blue-900 w-14 text-[11px]">{t.total}</th>
                        <th className={`px-1 py-1.5 text-center font-black uppercase border-r border-white/10 bg-blue-900 text-[11px] ${isBefaq ? 'w-16' : 'w-14'}`}>{t.avg}</th>
                        <th className={`px-1 py-1.5 text-center font-black uppercase border-r border-white/10 bg-blue-900 text-[11px] ${isBefaq ? 'w-20' : 'w-12'}`}>{t.grade}</th>
                        {!isBefaq && (
                          <th className="px-1 py-1.5 text-center font-black uppercase border-r border-white/10 bg-blue-900 w-13 min-w-[48px] text-[11px]">{t.gpa}</th>
                        )}
                        <th className="px-1 py-1.5 text-center font-black uppercase border-r border-white/10 bg-amber-900 w-13 text-[11px]">{isBangla ? 'উপস্থিতি' : 'Att.'}</th>
                        <th className="px-1 py-1.5 text-center font-black uppercase bg-blue-900 w-13 text-[11px]">{t.rank}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {pageData.map((student, idx) => {
                        const studentMarks = marksData[student.id] || {};
                        const hasAnyMark = subjects.some(s => {
                          const rawVal = typeof studentMarks[s.id] === 'object' ? studentMarks[s.id]?.obtained : studentMarks[s.id];
                          return rawVal !== undefined && rawVal !== '' && rawVal !== null;
                        }) || (student._total !== undefined && student._total !== null && student._total !== '' && Number(student._total) > 0) || student._hasAnyMark === true;

                        const total = hasAnyMark ? (student._total !== undefined && student._total !== '' ? student._total : 0) : '';
                        const cleanAvg = formatCleanNumber(student._avg);
                        const avgDisplay = hasAnyMark && cleanAvg !== '' ? `${toBnNum(cleanAvg)}%` : '';
                        const gpa = hasAnyMark
                          ? (isBefaq ? (student._gpa || '') : formatGpa(student._gpa))
                          : '';
                        const grade = hasAnyMark ? (student._grade || student._division || 'F') : '';
                        const rank = hasAnyMark ? (student._rank && student._rank !== '-' ? student._rank : '') : '';
                        const attendance = studentMarks['attendance'] !== undefined && String(studentMarks['attendance']).trim() !== ''
                          ? String(studentMarks['attendance']).trim()
                          : (student.attendance !== undefined && student.attendance !== null && String(student.attendance) !== 'N/A' && String(student.attendance) !== '0'
                              ? String(student.attendance)
                              : (student._attendance || '-'));

                        return (
                          <tr key={student.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}>
                            <td className={`px-1 py-1 font-black text-slate-900 border-r border-slate-200 ${cellFontClass}`}>{toBnNum(student.roll)}</td>
                            <td className={`px-2 py-1 font-black text-slate-900 border-r border-slate-200 uppercase tracking-tight whitespace-normal break-words leading-tight align-middle ${(student.student_name || '').length > 26 ? 'text-[11.5px]' : (student.student_name || '').length > 20 ? 'text-[12.5px]' : 'text-[13.5px]'}`}>{student.student_name}</td>
                            {visibleSubjects.map(s => {
                              const rawVal = typeof studentMarks[s.id] === 'object' ? studentMarks[s.id]?.obtained : studentMarks[s.id];
                              const hasMark = rawVal !== undefined && rawVal !== '' && rawVal !== null;
                              let totalVal: number | string = hasMark ? Number(rawVal) : '';
                              let cqVal = studentMarks[`${s.id}_cq`];
                              let mcqVal = studentMarks[`${s.id}_mcq`];
                              let prVal = studentMarks[`${s.id}_practical`];

                              if (!isBefaq && s.id) {
                                const children = subjects.filter(child => child !== s && Boolean(child.pair_with_id) && String(child.pair_with_id) === String(s.id));
                                children.forEach(child => {
                                    const cVal = typeof studentMarks[child.id] === 'object' ? studentMarks[child.id]?.obtained : studentMarks[child.id];
                                    if (cVal !== undefined && cVal !== '' && cVal !== null) {
                                      totalVal = Math.round(((typeof totalVal === 'number' ? totalVal : 0) + Number(cVal)) * 100) / 100;
                                    }
                                });
                              }
                              if (typeof totalVal === 'number' && Number.isFinite(totalVal)) {
                                totalVal = Math.round(totalVal * 100) / 100;
                              }
                              const cleanSubPart = (v: any) => {
                                if (v === undefined || v === null || v === '') return '';
                                const num = Number(v);
                                return Number.isFinite(num) ? toBnNum(Math.round(num * 100) / 100) : toBnNum(v);
                              };

                              return (
                                <td key={s.id} className={`px-0.5 py-1 text-center font-bold text-slate-900 border-r border-slate-200 ${cellFontClass}`}>
                                  {isHighSchool ? (
                                    <div className="flex flex-col leading-none">
                                      <span>{toBnNum(totalVal)}</span>
                                      <div className="flex justify-center gap-0.5 text-[5px] opacity-60 font-normal">
                                        <span>{cleanSubPart(cqVal)}</span>
                                        <span>{cleanSubPart(mcqVal)}</span>
                                        <span>{cleanSubPart(prVal)}</span>
                                      </div>
                                    </div>
                                  ) : toBnNum(totalVal)}
                                </td>
                              );
                            })}
                            <td className={`px-1 py-1 text-center font-black text-blue-900 border-r border-slate-200 bg-blue-50/40 ${cellFontClass} whitespace-nowrap`}>{toBnNum(total)}</td>
                            <td className={`px-1 py-1 text-center font-black text-slate-900 border-r border-slate-200 bg-slate-50/40 ${cellFontClass} whitespace-nowrap`}>{avgDisplay}</td>
                            <td className={`px-1 py-1 text-center font-black border-r border-slate-200 bg-slate-50/40 ${cellFontClass} whitespace-nowrap ${grade === 'F' || grade === 'রাসিব' ? 'text-red-800' : 'text-emerald-800'}`}>
                              {grade ? (
                                <span className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-white border border-slate-200 shadow-xs text-[11px] font-black ${grade === 'রাসিব' || grade === 'F' ? 'text-red-700' : 'text-emerald-700'}`}>
                                  {grade}
                                </span>
                              ) : ''}
                            </td>
                            {!isBefaq && (
                              <td className={`px-1 py-1 text-center font-black text-slate-900 border-r border-slate-200 bg-slate-50/40 ${cellFontClass} whitespace-nowrap`}>{toBnNum(gpa)}</td>
                            )}
                            <td className={`px-1 py-1 text-center font-black text-amber-900 border-r border-slate-200 bg-amber-50/40 ${cellFontClass} whitespace-nowrap`}>{toBnNum(attendance)}</td>
                            <td className={`px-1 py-1 text-center font-black text-[#2563EB] bg-blue-50/30 ${cellFontClass} whitespace-nowrap`}>{toBnNum(rank)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Footer */}
              <div className="flex justify-between items-end px-4 pt-1 z-20 mt-2 mb-1 border-t border-slate-100">
                <div className="flex flex-col items-center gap-1">
                    <div className="text-[9.5px] font-black text-slate-400">
                       {isBangla ? 'পৃষ্ঠা' : 'Page'} {toBnNum(pageIndex + 1)} / {toBnNum(totalPages)}
                    </div>
                </div>

                <div className="flex gap-16 items-end">
                  <div className="text-center flex flex-col items-center">
                    <div className="flex items-center justify-center relative mb-0.5 w-40" style={{ height: `${config.signature_height || 25}px` }}>
                    </div>
                    <div className="w-40 border-t border-slate-400 pt-0.5">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-700">{t.examController}</div>
                    </div>
                  </div>
                  <div className="text-center flex flex-col items-center">
                    <div className="flex items-center justify-center relative mb-0.5 w-40" style={{ height: `${config.signature_height || 25}px` }}>
                        {config.signature_url && (
                            <img src={config.signature_url} style={{ height: `${config.signature_height || 25}px` }} className="object-contain mix-blend-multiply absolute bottom-0" alt="Sig" crossOrigin="anonymous" />
                        )}
                    </div>
                    <div className="w-40 border-t border-slate-400 pt-0.5">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-700">{t.principal}</div>
                    </div>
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
