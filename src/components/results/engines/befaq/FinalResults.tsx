import React, { useState, useEffect } from 'react';
import { supabase } from 'supabase';
import { Institution, Class, Language, UserRole, BefaqExam, Profile } from 'types';
import { ArrowLeft, Plus, Save, Trash2, Download, Loader2, Calculator, Check, X, Trophy, FileText } from 'lucide-react';
import { t } from 'translations';
import { generateFinalResultPDF, generateFinalIndividualResultPDF, generateFinalMassMarksheetsPDF } from '../../../../utils/pdfGenerator';
import { sortMadrasahClasses } from 'pages/Classes';
import { fetchAllPaginated } from '../../../../utils/paginatedQuery';
import { resolveExamStudents, isAcademicYearActive } from '../../../../utils/historicalExamStudents';

interface FinalResultsProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role: UserRole;
  activeYear?: any;
  profile?: Profile | null;
}

interface BefaqFinalResult {
  id: string;
  institution_id: string;
  class_id: string;
  title: string;
  created_at: string;
  academic_year_id?: string;
  exams: {
    id: string;
    exam_id: string;
    weight: number;
    exam?: BefaqExam;
  }[];
}

const BefaqFinalResults: React.FC<FinalResultsProps> = ({ lang, madrasah, onBack, role, activeYear, profile }) => {
  const [results, setResults] = useState<BefaqFinalResult[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [viewResult, setViewResult] = useState<BefaqFinalResult | null>(null);
  
  // Create Form State
  const [title, setTitle] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [availableExams, setAvailableExams] = useState<BefaqExam[]>([]);
  const [selectedExams, setSelectedExams] = useState<{examId: string, weight: number}[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Result View State
  const [calculatedData, setCalculatedData] = useState<any[]>([]);
  const [resultLoading, setResultLoading] = useState(false);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [showDownloadLangModal, setShowDownloadLangModal] = useState(false);
  const [downloadModalPurpose, setDownloadModalPurpose] = useState<'resultlist' | 'marksheet' | 'single_marksheet'>('resultlist');
  const [marksheetDetailMode, setMarksheetDetailMode] = useState<'detailed' | 'compact'>('detailed');
  const [marksheetLayoutMode, setMarksheetLayoutMode] = useState<'a4_one' | 'a4_two'>('a4_one');
  const [downloadAction, setDownloadAction] = useState<((lang: 'en' | 'bn', includeBreakdown: boolean, layoutMode?: 'a4_one' | 'a4_two') => void) | null>(null);

  useEffect(() => {
    if (madrasah) {
      fetchClasses();
      fetchResults();
    }
  }, [madrasah]);

  const visibleResults = React.useMemo(() => {
    if (!activeYear?.id) return results;
    const isActiveSelected = !activeYear.status || activeYear.status === 'active';
    const targetId = String(activeYear.id);
    return results.filter((r: any) => {
      const resultYearId = r?.academic_year_id ? String(r.academic_year_id) : '';
      const examYearIds = (r?.exams || [])
        .map((e: any) => (e?.exam?.academic_year_id ? String(e.exam.academic_year_id) : ''))
        .filter(Boolean);
      if (resultYearId === targetId) return true;
      if (examYearIds.includes(targetId)) return true;
      if (isActiveSelected && !resultYearId && examYearIds.length === 0) return true;
      return false;
    });
  }, [results, activeYear?.id, activeYear?.status]);

  useEffect(() => {
    if (selectedClassId) {
      fetchExamsForClass(selectedClassId);
    }
  }, [selectedClassId, activeYear?.id]);

  useEffect(() => {
    if (viewResult) {
      calculateResult(viewResult);
    }
  }, [viewResult]);

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    const { data } = await supabase.from('classes').select('*').eq('institution_id', madrasah.id);
    if (data) {
      let filteredClasses = data;
      if (profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
        filteredClasses = data.filter(cls => profile.permissions?.allowed_classes?.includes(cls.id));
      }
      setClasses(sortMadrasahClasses(filteredClasses));
    }
  };

  const fetchResults = async () => {
    if (!madrasah?.id) {
      setLoading(false);
      return;
    }
    try {
      const { data, error } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', madrasah.id)
        .single();
        
      if (data && data.config_json && data.config_json.befaq_final_results) {
         setResults(data.config_json.befaq_final_results);
      } else {
         const saved = localStorage.getItem(`befaq_final_results_${madrasah?.id}`);
         if (saved) {
           setResults(JSON.parse(saved));
         }
      }
    } catch(err) {
      console.error(err);
    }
    setLoading(false);
  };

  const fetchExamsForClass = async (classId: string) => {
    const targetYearId = activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id;
    let query = supabase.from('befaq_exams').select('*').eq('marhala_id', classId);
    
    if (targetYearId) {
      query = query.eq('academic_year_id', targetYearId);
    } else {
      const yearStart = madrasah?.config_json?.academic_year_start;
      if (yearStart) {
        query = query.gte('created_at', yearStart);
      }
    }

    let { data, error } = await query;
    if (error && /academic_year_id/i.test(String(error.message || ''))) {
      let fallbackQuery = supabase.from('befaq_exams').select('*').eq('marhala_id', classId);
      const yearStart = madrasah?.config_json?.academic_year_start;
      if (yearStart) {
        fallbackQuery = fallbackQuery.gte('created_at', yearStart);
      }
      const fallbackRes = await fallbackQuery;
      data = fallbackRes.data;
    }
    if (data) setAvailableExams(data);
  };

  const handleSave = async () => {
    if (!title || !selectedClassId || selectedExams.length === 0) return;
    setIsSaving(true);
    
    const totalWeight = selectedExams.reduce((sum, e) => sum + e.weight, 0);
    if (totalWeight <= 0) {
      alert('Total weight must be greater than 0%');
      setIsSaving(false);
      return;
    }

    const newResult: BefaqFinalResult = {
      id: crypto.randomUUID(),
      institution_id: madrasah!.id,
      class_id: selectedClassId,
      title,
      created_at: new Date().toISOString(),
      ...(activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id
        ? { academic_year_id: activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id }
        : {}),
      exams: selectedExams.map(e => ({
        id: crypto.randomUUID(),
        exam_id: e.examId,
        weight: e.weight,
        exam: availableExams.find(ex => ex.id === e.examId)
      }))
    };

    const updated = [newResult, ...results];
    setResults(updated);
    
    // Save to DB
    if (madrasah?.id) {
      try {
        const { data: instData } = await supabase.from('institutions').select('config_json').eq('id', madrasah.id).single();
        const currentConfig = instData?.config_json || madrasah?.config_json || {};
        const newConfig = {
          ...currentConfig,
          befaq_final_results: updated,
        };
        await supabase.from('institutions').update({ config_json: newConfig }).eq('id', madrasah.id);
      } catch(err) {
         console.error("Error saving befaq final results to db", err);
      }
    }

    localStorage.setItem(`befaq_final_results_${madrasah?.id}`, JSON.stringify(updated));
    setShowCreate(false);
    resetForm();
    setIsSaving(false);
  };

  const resetForm = () => {
    setTitle('');
    setSelectedClassId('');
    setSelectedExams([]);
    setAvailableExams([]);
  };

  const handleDelete = async (id: string) => {
    if (confirm('Are you sure?')) {
      const updated = results.filter(r => r.id !== id);
      setResults(updated);
      
      if (madrasah?.id) {
        try {
          const { data: instData } = await supabase.from('institutions').select('config_json').eq('id', madrasah.id).single();
          const currentConfig = instData?.config_json || madrasah?.config_json || {};
          const newConfig = {
            ...currentConfig,
            befaq_final_results: updated,
          };
          await supabase.from('institutions').update({ config_json: newConfig }).eq('id', madrasah.id);
        } catch(err) {
           console.error("Error deleting befaq final result", err);
        }
      }
      
      localStorage.setItem(`befaq_final_results_${madrasah?.id}`, JSON.stringify(updated));
    }
  };

  const getDivision = (percentage: number) => {
    if (percentage >= 80) return 'মুমতায';
    if (percentage >= 65) return 'জা. জিদ্দান';
    if (percentage >= 50) return 'জায়্যিদ';
    if (percentage >= 35) return 'মাকবুল';
    return 'রাসিব';
  };

  const calculateResult = async (result: BefaqFinalResult) => {
    setResultLoading(true);
    try {
      if (!madrasah) throw new Error('Institution not found');

      // 1. Fetch Marks, Subjects, and exam metadata FIRST so promoted historical students can be recovered
      const examDataPromises = result.exams.map(async (config, idx) => {
        const [{ data: marks }, { data: subjects }, examMetaRes] = await Promise.all([
          fetchAllPaginated(() =>
            supabase
              .from('befaq_results')
              .select('*')
              .eq('exam_id', config.exam_id)
          ),
          supabase
            .from('befaq_subjects')
            .select('*')
            .eq('exam_id', config.exam_id),
          (async () => {
            if (config.exam?.exam_name && (config.exam as any)?.academic_year_id) {
              return { data: { exam_name: config.exam.exam_name, academic_year_id: (config.exam as any).academic_year_id } };
            }
            const res = await supabase
              .from('befaq_exams')
              .select('exam_name, academic_year_id')
              .eq('id', config.exam_id)
              .maybeSingle();
            if (res.error && /academic_year_id/i.test(String(res.error.message || ''))) {
              return supabase
                .from('befaq_exams')
                .select('exam_name')
                .eq('id', config.exam_id)
                .maybeSingle();
            }
            return res;
          })()
        ]);

        const examMeta = (examMetaRes as any)?.data;
        const examName =
          config.exam?.exam_name ||
          examMeta?.exam_name ||
          `পরীক্ষা ${idx + 1}`;

        return {
          examId: config.exam_id,
          examName,
          academicYearId: (config.exam as any)?.academic_year_id || examMeta?.academic_year_id || null,
          weight: config.weight,
          marks: marks || [],
          subjects: subjects || []
        };
      });

      const examsData = await Promise.all(examDataPromises);

      // 2. Resolve students (current class roster + promoted historical students from befaq_results & promotion_logs)
      const markStudentIds = Array.from(
        new Set(
          examsData.flatMap((e) => (e.marks || []).map((m: any) => m?.student_id)).filter(Boolean).map(String)
        )
      );
      const configActiveYearId = (madrasah?.config_json as any)?.active_academic_year_id || null;
      const firstExamYearId = examsData.find((e) => e.academicYearId)?.academicYearId || null;
      const resultYearId = result.academic_year_id || firstExamYearId || activeYear?.id || configActiveYearId || null;
      const resolvedClassNameForLookup = classes.find(c => c.id === result.class_id)?.class_name || '';

      const students = await resolveExamStudents({
        supabase,
        institutionId: madrasah.id,
        classId: result.class_id,
        className: resolvedClassNameForLookup,
        academicYearId: resultYearId,
        isActiveYear: isAcademicYearActive(resultYearId, activeYear, configActiveYearId),
        markStudentIds
      });

      if (!students || students.length === 0) {
        setCalculatedData([]);
        setResultLoading(false);
        return;
      }

      // 3. Process Data
      // Get unique subjects (by name) to merge across exams if needed, 
      // but for Befaq usually exams are distinct. 
      // Let's list all subjects from all exams for the table header.
      // If multiple exams have same subject name, we might want to average them or list them separately.
      // For simplicity, let's list unique subject names.
      const normalizeSubjectKey = (name?: string | null) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const cleanSubjectDisplay = (name?: string | null) => String(name || '').trim().replace(/\s+/g, ' ');
      const uniqueSubjects = new Map<string, string>();
      examsData.forEach(e => {
        (e.subjects || []).forEach((s: any) => {
          const clean = cleanSubjectDisplay(s?.subject_name);
          const key = normalizeSubjectKey(clean);
          if (key && !uniqueSubjects.has(key)) uniqueSubjects.set(key, clean);
        });
      });
      const subjectList = Array.from(uniqueSubjects.values());
      setSubjects(subjectList);

      const roundOne = (n: number) => Math.round(n * 10) / 10;
      const formatCleanMark = (n: number) => {
        const r = roundOne(n);
        return Number.isInteger(r) ? String(r) : r.toFixed(1);
      };
      const resolvedClassName = classes.find(c => c.id === result.class_id)?.class_name || '';

      // Calculate for each student
      const processed = students.map(student => {
        const studentMarks: any = {};
        const subjectDetails: Record<string, any> = {};
        const termBreakdown: Record<string, Array<{
          examName: string;
          weight: number;
          rawMark: number | string;
          fullMarks: number;
          weightedMark: string;
        }>> = {};
        let totalWeightedMarks = 0;
        let grandTotalPossible = 0;

        subjectList.forEach(subName => {
          const subKey = normalizeSubjectKey(subName);
          let weightedSum = 0;
          let subjectMaxWeighted = 0;
          const subTerms: Array<{
            examName: string;
            weight: number;
            rawMark: number | string;
            fullMarks: number;
            weightedMark: string;
          }> = [];

          // Determine target full marks for this subject across selected exams (max total_marks, fallback 100)
          let targetFullMarks = 0;
          examsData.forEach(exam => {
            const sDef = (exam.subjects || []).find((s: any) => normalizeSubjectKey(s?.subject_name) === subKey);
            if (!sDef) return;
            const fm = Number(sDef.total_marks) > 0 ? Number(sDef.total_marks) : 0;
            if (fm > targetFullMarks) targetFullMarks = fm;
          });
          if (targetFullMarks <= 0) targetFullMarks = 100;
          
          examsData.forEach(exam => {
            const subject = (exam.subjects || []).find((s: any) => normalizeSubjectKey(s?.subject_name) === subKey);
            if (subject) {
               const termFullMarks = Number(subject.total_marks) > 0 ? Number(subject.total_marks) : targetFullMarks;
               const scaleRatio = termFullMarks > 0 ? (targetFullMarks / termFullMarks) : 1;
               const weightFactor = exam.weight / 100;
               const maxContribution = targetFullMarks * weightFactor;
               subjectMaxWeighted += maxContribution;

               const markEntry = exam.marks.find((m: any) => 
                 m.student_id === student.id && 
                 m.subject_id === subject.id
               );
               
               const hasRaw =
                 markEntry &&
                 markEntry.marks_obtained !== '' &&
                 markEntry.marks_obtained !== null &&
                 markEntry.marks_obtained !== undefined;
               const obtained = hasRaw ? parseFloat(markEntry.marks_obtained) || 0 : 0;
               const contribution = (obtained * scaleRatio) * weightFactor;
               if (hasRaw) {
                 weightedSum += contribution;
               }

               subTerms.push({
                 examName: exam.examName,
                 weight: exam.weight,
                 rawMark: hasRaw ? obtained : '-',
                 fullMarks: termFullMarks,
                 weightedMark: hasRaw ? formatCleanMark(contribution) : '-'
               });
            }
          });
          
          const cleanWeighted = formatCleanMark(weightedSum);
          const effectiveFull = roundOne(subjectMaxWeighted > 0 ? subjectMaxWeighted : 100);
          const effectivePass = roundOne(effectiveFull * 0.35);
          const subPct = effectiveFull > 0 ? (weightedSum / effectiveFull) * 100 : 0;
          const subDiv = getDivision(subPct);

          studentMarks[subName] = cleanWeighted;
          termBreakdown[subName] = subTerms;
          subjectDetails[subName] = {
            full_marks: effectiveFull,
            pass_marks: effectivePass,
            marks_obtained: cleanWeighted,
            grade: subDiv,
            grade_point: `${formatCleanMark(subPct)}%`,
            is_optional: false
          };
          totalWeightedMarks += weightedSum;
          grandTotalPossible += subjectMaxWeighted;
        });

        const percentage = grandTotalPossible > 0 ? (totalWeightedMarks / grandTotalPossible) * 100 : 0;
        const division = getDivision(percentage);
        const cleanPct = formatCleanMark(percentage);

        return {
          ...student,
          classes: resolvedClassName ? { class_name: resolvedClassName } : (student as any).classes,
          class_name: resolvedClassName || (student as any).class_name || '',
          marks: studentMarks,
          subjectDetails,
          termBreakdown,
          total: formatCleanMark(totalWeightedMarks),
          total_full_marks: formatCleanMark(grandTotalPossible),
          percentage: cleanPct,
          gpa: `${cleanPct}%`,
          grade: division,
          division,
          grandTotalPossible
        };
      });

      // Compute class highest per subject
      const subjectHighestMap: Record<string, string> = {};
      subjectList.forEach(subName => {
        let maxVal = -1;
        processed.forEach(std => {
          const val = parseFloat(std.marks?.[subName]);
          if (!Number.isNaN(val) && val > maxVal) maxVal = val;
        });
        if (maxVal >= 0) {
          subjectHighestMap[subName] = formatCleanMark(maxVal);
        }
      });
      processed.forEach(std => {
        subjectList.forEach(subName => {
          if (std.subjectDetails?.[subName]) {
            std.subjectDetails[subName].class_highest = subjectHighestMap[subName] ?? '-';
          }
        });
      });

      // Sort by Pass status then Total Marks (Rank)
      processed.sort((a, b) => {
        const failedA = a.division === 'রাসিব';
        const failedB = b.division === 'রাসিব';
        if (!failedA && failedB) return -1;
        if (failedA && !failedB) return 1;

        const totalDiff = parseFloat(b.total) - parseFloat(a.total);
        if (Math.abs(totalDiff) > 0.001) return totalDiff;

        const rollA = parseInt(a.roll) || 0;
        const rollB = parseInt(b.roll) || 0;
        return rollA - rollB;
      });
      
      // Add Rank with tie-handling (Dense Ranking)
      let currentRank = 1;
      const ranked = processed.map((p, i) => {
        if (i > 0) {
          const prev = processed[i - 1];
          const failedPrev = prev.division === 'রাসিব';
          const failedP = p.division === 'রাসিব';
          const isTie = (
            failedPrev === failedP &&
            Math.abs(parseFloat(prev.total) - parseFloat(p.total)) < 0.001
          );
          if (!isTie) {
            currentRank++;
          }
        }
        return { ...p, rank: currentRank };
      });
      
      setCalculatedData(ranked);

    } catch (error) {
      console.error(error);
      alert('Error calculating results');
    }
    setResultLoading(false);
  };

  const handleDownloadPDF = async (downloadLang: 'en' | 'bn' = lang) => {
    if (!viewResult || !madrasah) return;

    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      // Use existing PDF generator but maybe we need a Befaq specific one?
      // For now, reuse the generic one, passing division as grade
      const pdfData = calculatedData.map(d => ({
          ...d,
          grade: d.division, // Map division to grade field for PDF
          gpa: d.percentage + '%' // Map percentage to GPA field
      }));

      await generateFinalResultPDF(
          viewResult.title,
          classes.find(c => c.id === viewResult.class_id)?.class_name || '',
          subjects,
          pdfData,
          madrasah,
          downloadLang,
          (p) => setDownloadProgress(p),
          false,
          viewResult.class_id
      );
    } catch (error) {
      console.error('Download error:', error);
      alert('Error downloading PDF');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleDownloadIndividualMarksheet = async (
    student: any,
    downloadLang: 'en' | 'bn' = lang,
    includeTermBreakdown: boolean = marksheetDetailMode === 'detailed'
  ) => {
    if (!viewResult || !madrasah) return;
    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      const className = classes.find(c => c.id === viewResult.class_id)?.class_name || '';
      await generateFinalIndividualResultPDF(
        student,
        viewResult.title,
        subjects,
        madrasah,
        downloadLang,
        (p) => setDownloadProgress(p),
        {
          classId: viewResult.class_id,
          className,
          isBefaq: true,
          resultEngine: 'befaq',
          includeTermBreakdown
        }
      );
    } catch (error) {
      console.error('Marksheet download error:', error);
      alert('Error downloading Mark Sheet');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleDownloadMassMarksheets = async (
    downloadLang: 'en' | 'bn' = lang,
    includeTermBreakdown: boolean = marksheetDetailMode === 'detailed',
    layoutMode: 'a4_one' | 'a4_two' = marksheetLayoutMode
  ) => {
    if (!viewResult || !madrasah || calculatedData.length === 0) return;
    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      const className = classes.find(c => c.id === viewResult.class_id)?.class_name || '';
      await generateFinalMassMarksheetsPDF(
        calculatedData,
        viewResult.title,
        subjects,
        madrasah,
        downloadLang,
        (p) => setDownloadProgress(p),
        layoutMode,
        {
          classId: viewResult.class_id,
          className,
          isBefaq: true,
          resultEngine: 'befaq',
          includeTermBreakdown
        }
      );
    } catch (error) {
      console.error('Mass marksheet download error:', error);
      alert('Error downloading Mark Sheets');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20">
      {isDownloading && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[1000] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center animate-in zoom-in duration-300">
            <div className="relative w-24 h-24 mx-auto mb-6">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle 
                  className="text-slate-100 dark:text-slate-800" 
                  strokeWidth="8" 
                  stroke="currentColor" 
                  fill="transparent" 
                  r="42" 
                  cx="50" 
                     cy="50" 
                />
                <circle 
                  className="text-blue-600 transition-all duration-300 ease-out" 
                  strokeWidth="8" 
                  strokeDasharray={263.89} 
                  strokeDashoffset={263.89 * (1 - downloadProgress / 100)} 
                  strokeLinecap="round" 
                  stroke="currentColor" 
                  fill="transparent" 
                  r="42" 
                  cx="50" 
                  cy="50" 
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center font-black text-xl dark:text-white">
                {downloadProgress}%
              </div>
            </div>
            <h3 className="text-xl font-black mb-2 dark:text-white">
              {lang === 'bn' ? 'ফাইল তৈরি হচ্ছে...' : 'Generating File...'}
            </h3>
            <p className="text-slate-500 text-sm">
              {lang === 'bn' ? 'দয়া করে কিছুক্ষণ অপেক্ষা করুন।' : 'Please wait while we prepare your document.'}
            </p>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between px-2">
        <div className="flex items-center gap-3">
          <button onClick={viewResult ? () => setViewResult(null) : onBack} className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-emerald-50 border-emerald-100 text-emerald-600'}`}>
            <ArrowLeft size={20}/>
          </button>
          <h1 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} font-noto`}>
            {viewResult ? viewResult.title : 'চূড়ান্ত ফলাফল (বেফাক)'}
          </h1>
        </div>
        {!viewResult && (
          <button onClick={() => setShowCreate(true)} className="w-10 h-10 bg-emerald-600 text-white rounded-xl shadow-premium flex items-center justify-center active:scale-95 transition-all">
            <Plus size={20}/>
          </button>
        )}
        {viewResult && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Detailed vs Compact Marksheet Toggle */}
            <div className={`flex items-center p-1 rounded-xl border text-[11px] font-black ${
              madrasah?.theme === 'dark'
                ? 'bg-slate-800 border-slate-700'
                : 'bg-slate-100 border-slate-200'
            }`}>
              <button
                type="button"
                onClick={() => setMarksheetDetailMode('detailed')}
                className={`px-2.5 py-1.5 rounded-lg transition-all whitespace-nowrap ${
                  marksheetDetailMode === 'detailed'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : (madrasah?.theme === 'dark' ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                }`}
              >
                {lang === 'bn' ? 'বিস্তারিত' : 'Detailed'}
              </button>
              <button
                type="button"
                onClick={() => setMarksheetDetailMode('compact')}
                className={`px-2.5 py-1.5 rounded-lg transition-all whitespace-nowrap ${
                  marksheetDetailMode === 'compact'
                    ? 'bg-slate-700 text-white shadow-sm dark:bg-slate-600'
                    : (madrasah?.theme === 'dark' ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                }`}
              >
                {lang === 'bn' ? 'সংক্ষিপ্ত' : 'Compact'}
              </button>
            </div>

            <button
              onClick={() => {
                setDownloadModalPurpose('marksheet');
                setDownloadAction(() => (l: 'en' | 'bn', includeBreakdown: boolean, lMode?: 'a4_one' | 'a4_two') =>
                  handleDownloadMassMarksheets(l, includeBreakdown, lMode)
                );
                setShowDownloadLangModal(true);
              }}
              className={`h-10 px-3 rounded-xl flex items-center justify-center gap-1.5 font-black text-xs border transition-all active:scale-95 ${
                madrasah?.theme === 'dark'
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              }`}
              title={lang === 'bn' ? 'সকল মার্কশীট ডাউনলোড' : 'Download All Marksheets'}
            >
              <FileText size={16} />
              <span className="hidden sm:inline">{lang === 'bn' ? 'সকল মার্কশীট' : 'Marksheets'}</span>
            </button>
            <button onClick={() => {
                setDownloadModalPurpose('resultlist');
                setDownloadAction(() => (l: 'en' | 'bn') => handleDownloadPDF(l));
                setShowDownloadLangModal(true);
            }} className="w-10 h-10 bg-emerald-600 text-white rounded-xl shadow-premium flex items-center justify-center active:scale-95 transition-all" title={lang === 'bn' ? 'রেজাল্ট শীট PDF' : 'Result Sheet PDF'}>
              <Download size={20}/>
            </button>
          </div>
        )}
      </div>

      {!viewResult && (
        <div className="space-y-4">
          {loading ? (
            <div className="flex justify-center py-10"><Loader2 className="animate-spin text-emerald-600" /></div>
          ) : visibleResults.length === 0 ? (
            <div className="text-center py-20 text-slate-400">
                <Trophy size={48} className="mx-auto mb-4 opacity-20" />
                <p>কোনো চূড়ান্ত ফলাফল তৈরি করা হয়নি</p>
            </div>
          ) : (
            visibleResults.map(result => (
              <div key={result.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2rem] border shadow-bubble flex items-center justify-between`}>
                <div>
                  <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>{result.title}</h3>
                  <p className="text-xs text-slate-400 font-bold mt-1">
                    {classes.find(c => c.id === result.class_id)?.class_name} • {result.exams?.length} Exams
                  </p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setViewResult(result)} className="w-10 h-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center border border-emerald-100">
                    <Calculator size={20}/>
                  </button>
                  <button onClick={() => handleDelete(result.id)} className="w-10 h-10 bg-red-50 text-red-500 rounded-xl flex items-center justify-center border border-red-100">
                    <Trash2 size={20}/>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {viewResult && (
        <div className="space-y-4">
          {resultLoading ? (
            <div className="flex justify-center py-20"><Loader2 className="animate-spin text-emerald-600" size={40} /></div>
          ) : (
            <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2.5rem] shadow-bubble border overflow-x-auto no-scrollbar`}>
              <table className="w-full text-left">
                <thead>
                  <tr className={`border-b ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-50'}`}>
                    <th className="py-4 text-[10px] font-black text-slate-400 uppercase pr-4">মেধা</th>
                    <th className="py-4 text-[10px] font-black text-slate-400 uppercase pr-4">রোল/নাম</th>
                    {subjects.map(s => (
                      <th key={s} className="py-4 text-[10px] font-black text-slate-400 uppercase text-center min-w-[80px]">{s}</th>
                    ))}
                    <th className="py-4 text-[10px] font-black text-emerald-400 uppercase text-center">মোট</th>
                    <th className="py-4 text-[10px] font-black text-purple-400 uppercase text-center">বিভাগ</th>
                    <th className="py-4 text-[10px] font-black text-slate-400 uppercase text-center">মার্কশীট</th>
                  </tr>
                </thead>
                <tbody>
                  {calculatedData.map((student) => (
                    <tr key={student.id} className={`border-b ${madrasah?.theme === 'dark' ? 'border-slate-800/50' : 'border-slate-50'} last:border-0`}>
                      <td className="py-4 pr-4 font-black text-emerald-600">#{student.rank}</td>
                      <td className="py-4 pr-4">
                        <div className="flex flex-col">
                          <span className="text-[10px] font-black text-slate-400 leading-none mb-1">রোল: {student.roll}</span>
                          <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-[#1E3A8A]'} text-xs font-noto truncate max-w-[120px]`}>{student.student_name}</span>
                        </div>
                      </td>
                      {subjects.map(sub => (
                        <td key={sub} className={`py-4 px-2 text-center font-black ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-600'} text-xs`}>
                          {student.marks[sub] || '-'}
                        </td>
                      ))}
                      <td className="py-4 px-2 text-center font-black text-emerald-600 text-xs">{student.total}</td>
                      <td className="py-4 px-2 text-center font-black text-purple-600 text-xs">{student.division}</td>
                      <td className="py-4 px-2 text-center">
                        <button
                          onClick={() => {
                            setDownloadModalPurpose('single_marksheet');
                            setDownloadAction(() => (l: 'en' | 'bn', includeBreakdown: boolean) =>
                              handleDownloadIndividualMarksheet(student, l, includeBreakdown)
                            );
                            setShowDownloadLangModal(true);
                          }}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all mx-auto ${
                            madrasah?.theme === 'dark'
                              ? 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'
                              : 'bg-slate-50 text-slate-500 border border-slate-200 hover:bg-emerald-50 hover:text-emerald-600'
                          }`}
                          title={lang === 'bn' ? 'মার্কশীট ডাউনলোড' : 'Download Marksheet'}
                        >
                          <FileText size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* CREATE MODAL */}
      {/* Modals */}
      {showDownloadLangModal && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} rounded-[2rem] p-6 w-full max-w-md shadow-2xl`}>
                  <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} mb-4 text-center`}>
                    {(downloadModalPurpose === 'marksheet' || downloadModalPurpose === 'single_marksheet')
                      ? (lang === 'bn' ? 'মার্কশীট ফরমেট ও ভাষা নির্বাচন করুন' : 'Select Marksheet Format & Language')
                      : 'Select Language / ভাষা নির্বাচন করুন'}
                  </h3>

                  {(downloadModalPurpose === 'marksheet' || downloadModalPurpose === 'single_marksheet') && (
                    <div className="mb-5 space-y-2 text-left">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1">
                        {lang === 'bn' ? '১. মার্কশীটের ধরন নির্বাচন করুন:' : '1. Select Marksheet Format:'}
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setMarksheetDetailMode('detailed')}
                          className={`p-3 rounded-2xl border text-left transition-all ${
                            marksheetDetailMode === 'detailed'
                              ? 'border-indigo-600 bg-indigo-50/90 text-indigo-900 dark:bg-indigo-950/50 dark:border-indigo-500 dark:text-indigo-200 ring-2 ring-indigo-500/20'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="font-black text-xs leading-snug">
                            {lang === 'bn' ? 'বিস্তারিত মার্কশিট (সব পরীক্ষাসহ)' : 'Detailed (All Exams)'}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-bold">
                            {lang === 'bn' ? 'প্রতি পরীক্ষার নম্বর ও ওয়েটেজ' : 'Per-exam raw & weighted'}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setMarksheetDetailMode('compact')}
                          className={`p-3 rounded-2xl border text-left transition-all ${
                            marksheetDetailMode === 'compact'
                              ? 'border-blue-600 bg-blue-50/90 text-blue-900 dark:bg-blue-950/50 dark:border-blue-500 dark:text-blue-200 ring-2 ring-blue-500/20'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="font-black text-xs leading-snug">
                            {lang === 'bn' ? 'সংক্ষিপ্ত মার্কশিট (শুধু মোট নম্বর)' : 'Compact (Totals Only)'}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-bold">
                            {lang === 'bn' ? 'শুধু চূড়ান্ত মোট নম্বর' : 'Final totals only'}
                          </div>
                        </button>
                      </div>
                    </div>
                  )}

                  {downloadModalPurpose === 'marksheet' && (
                    <div className="mb-5 space-y-2 text-left">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1">
                        {lang === 'bn' ? '২. পেইজ ফরমেট নির্বাচন (Page Format)' : '2. Select Page Format'}
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setMarksheetLayoutMode('a4_one')}
                          className={`p-3 rounded-2xl border text-left transition-all relative ${
                            marksheetLayoutMode === 'a4_one'
                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20 shadow-sm'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="font-bold text-xs flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0"></span>
                            {lang === 'bn' ? 'A4 ১টি (১ পেজে ১টি)' : 'A4 - 1 per page'}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1 font-bold">
                            {lang === 'bn' ? '১ পেজে ১জন শিক্ষার্থী' : '1 marksheet on 1 page'}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setMarksheetLayoutMode('a4_two')}
                          className={`p-3 rounded-2xl border text-left transition-all relative ${
                            marksheetLayoutMode === 'a4_two'
                              ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20 shadow-sm'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="font-bold text-xs flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0"></span>
                            {lang === 'bn' ? 'A4 ২টি (১ পেজে ২টি)' : 'A4 - 2 per page'}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1 font-bold">
                            {lang === 'bn' ? '১ পেজে ২জন শিক্ষার্থী' : '2 marksheets on 1 page'}
                          </div>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1 text-left">
                        {downloadModalPurpose === 'marksheet'
                          ? (lang === 'bn' ? '৩. ভাষা নির্বাচন করুন:' : '3. Select Language:')
                          : downloadModalPurpose === 'single_marksheet'
                            ? (lang === 'bn' ? '২. ভাষা নির্বাচন করুন:' : '2. Select Language:')
                            : (lang === 'bn' ? 'ভাষা নির্বাচন করুন:' : 'Select Language:')}
                      </label>
                      <button 
                          onClick={() => {
                              if (downloadAction) downloadAction('en', marksheetDetailMode === 'detailed', marksheetLayoutMode);
                              setShowDownloadLangModal(false);
                          }}
                          className="w-full py-3 bg-blue-50 text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30 font-bold rounded-xl border border-blue-100 hover:bg-blue-100 transition-colors"
                      >
                          English
                      </button>
                      <button 
                          onClick={() => {
                              if (downloadAction) downloadAction('bn', marksheetDetailMode === 'detailed', marksheetLayoutMode);
                              setShowDownloadLangModal(false);
                          }}
                          className="w-full py-3 bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 font-bold rounded-xl border border-emerald-100 hover:bg-emerald-100 transition-colors"
                      >
                          বাংলা (Bengali)
                      </button>
                      <button 
                          onClick={() => setShowDownloadLangModal(false)}
                          className="w-full py-3 bg-slate-50 text-slate-500 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-bold rounded-xl border border-slate-200 hover:bg-slate-100 transition-colors mt-4"
                      >
                          {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                  </div>
              </div>
          </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[999] flex items-center justify-center p-6">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} w-full max-w-md rounded-[3rem] p-8 space-y-6 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto`}>
            <div className="flex items-center justify-between">
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>নতুন চূড়ান্ত ফলাফল</h3>
              <button onClick={() => setShowCreate(false)} className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-400'} rounded-xl flex items-center justify-center`}><X size={18} /></button>
            </div>
            
            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1 block">ফলাফলের নাম</label>
                <input type="text" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-4 font-black text-sm outline-none border-2 border-transparent focus:border-emerald-600/20`} placeholder="উদাহরণ: বার্ষিক ফলাফল ২০২৪" value={title} onChange={e => setTitle(e.target.value)} />
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1 block">মারহালা (ক্লাস)</label>
                <select className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-4 font-black text-sm outline-none border-2 border-transparent focus:border-emerald-600/20`} value={selectedClassId} onChange={e => setSelectedClassId(e.target.value)}>
                  <option value="">মারহালা নির্বাচন করুন</option>
                  {classes.map(c => <option key={c.id} value={c.id}>{c.class_name}</option>)}
                </select>
              </div>

              {selectedClassId && (
                <div className="space-y-3">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1 block">পরীক্ষা ও গুরুত্ব (Weight) নির্বাচন করুন</label>
                  {availableExams.map(exam => {
                    const isSelected = selectedExams.some(e => e.examId === exam.id);
                    const weight = selectedExams.find(e => e.examId === exam.id)?.weight || 0;

                    return (
                      <div key={exam.id} className={`p-4 rounded-2xl border transition-all ${isSelected ? (madrasah?.theme === 'dark' ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-emerald-50 border-emerald-200') : (madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100')}`}>
                        <div className="flex items-center justify-between mb-2">
                          <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} text-sm`}>{exam.exam_name}</span>
                          <button 
                            onClick={() => {
                              if (isSelected) {
                                setSelectedExams(selectedExams.filter(e => e.examId !== exam.id));
                              } else {
                                setSelectedExams([...selectedExams, { examId: exam.id, weight: 0 }]);
                              }
                            }}
                            className={`w-6 h-6 rounded-lg flex items-center justify-center border ${isSelected ? 'bg-emerald-600 border-emerald-600 text-white' : (madrasah?.theme === 'dark' ? 'bg-slate-700 border-slate-600 text-transparent' : 'bg-white border-slate-200 text-transparent')}`}
                          >
                            <Check size={14} />
                          </button>
                        </div>
                        {isSelected && (
                          <div className="flex items-center gap-2">
                            <input 
                              type="number" 
                              className={`w-20 h-8 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-emerald-200 text-[#1E293B]'} rounded-lg px-2 font-black text-xs outline-none border text-center`} 
                              placeholder="0"
                              value={weight || ''}
                              onChange={e => {
                                const val = parseFloat(e.target.value) || 0;
                                setSelectedExams(selectedExams.map(ex => ex.examId === exam.id ? { ...ex, weight: val } : ex));
                              }}
                            />
                            <span className="text-xs font-black text-emerald-400">% Weight</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  
                  <div className="flex items-center justify-between px-2 pt-2">
                    <span className="text-xs font-black text-slate-400">মোট গুরুত্ব:</span>
                    <span className={`text-sm font-black ${selectedExams.reduce((sum, e) => sum + e.weight, 0) > 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                      {selectedExams.reduce((sum, e) => sum + e.weight, 0)}%
                    </span>
                  </div>
                </div>
              )}

              <button onClick={handleSave} className="w-full py-4 bg-emerald-600 text-white font-black rounded-2xl shadow-premium flex items-center justify-center gap-2 active:scale-95 transition-all">
                <Save size={20} /> ফলাফল সংরক্ষণ করুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BefaqFinalResults;
