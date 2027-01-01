import React, { useState, useEffect } from 'react';
import { supabase } from 'supabase';
import { Institution, Class, Exam, FinalResult, FinalResultExam, Language, UserRole, Student, Profile } from 'types';
import { ArrowLeft, Plus, Save, Trash2, Download, Loader2, Calculator, Check, X, AlertCircle, SlidersHorizontal, Info, Eye, Sparkles } from 'lucide-react';
import { t } from 'translations';
import {
  generateFinalResultPDF,
  generateFinalIndividualResultPDF,
  generateFinalMassMarksheetsPDF,
  generateCompositeProgressReportPDF,
  generateMassCompositeProgressReportPDF
} from '../../../../utils/pdfGenerator';
import type {
  CompositeNestedMeta,
  CompositeTermColumn,
  CompositeTermData,
  CompositeTermSubjectValue
} from '../../../pdf/CompositeProgressReportTemplate';
import { sortMadrasahClasses } from 'pages/Classes';
import { FileText } from 'lucide-react';
import { fetchAllPaginated } from '../../../../utils/paginatedQuery';
import { resolvePassMark, getSubjectGradeAndPoint, getHighSchoolComponentFailureDetails, getOptionalBonusMarks } from '../../../../utils/resultCalculations';
import { resolveExamStudents, isAcademicYearActive } from '../../../../utils/historicalExamStudents';
import { fetchExamAttendanceStats } from '../../../../utils/examAttendanceStats';

interface FinalResultsProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role: UserRole;
  activeYear?: any;
  profile?: Profile | null;
}

const FinalResults: React.FC<FinalResultsProps> = ({ lang, madrasah, onBack, role, activeYear, profile }) => {
  const [results, setResults] = useState<FinalResult[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [viewResult, setViewResult] = useState<FinalResult | null>(null);
  
  // Create Form State
  const [title, setTitle] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [availableExams, setAvailableExams] = useState<Exam[]>([]);
  const [createSourceTab, setCreateSourceTab] = useState<'exams' | 'final_results'>('exams');
  const [selectedExams, setSelectedExams] = useState<Array<{
    examId: string;
    weight: number;
    sourceType?: 'exam' | 'final_result';
    finalResultId?: string;
    examName?: string;
  }>>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Result View State
  const [calculatedData, setCalculatedData] = useState<any[]>([]);
  const [resultLoading, setResultLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [showBreakdown, setShowBreakdown] = useState(false);

  const termLegendItems = React.useMemo(() => {
    let best: Array<{ examName: string; weight: number | string }> = [];
    for (const std of calculatedData || []) {
      const bd = std?.termBreakdown;
      if (!bd || typeof bd !== 'object') continue;
      for (const sub of subjects || []) {
        const list = bd[sub];
        if (Array.isArray(list) && list.length > best.length) {
          best = list.map((tb: any, idx: number) => ({
            examName: String(tb?.examName || `Term ${idx + 1}`),
            weight: tb?.weight ?? '',
          }));
        }
      }
    }
    return best;
  }, [calculatedData, subjects]);

  const toDisplayNum = (n: number | string) =>
    lang === 'bn' ? String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(n);

  const getTermEntry = (
    std: any,
    sub: string,
    term: { examName: string; weight: number | string },
    idx: number
  ) => {
    const list = std?.termBreakdown?.[sub];
    if (!Array.isArray(list) || list.length === 0) return null;
    const exact = list.find(
      (tb: any) =>
        String(tb?.examName || '').trim() === term.examName.trim() &&
        String(tb?.weight ?? '') === String(term.weight ?? '')
    );
    if (exact) return exact;
    if (list.length === termLegendItems.length) return list[idx] || null;
    return list.find((tb: any) => String(tb?.examName || '').trim() === term.examName.trim()) || null;
  };
  const [showDownloadLangModal, setShowDownloadLangModal] = useState(false);
  const [downloadModalType, setDownloadModalType] = useState<'resultlist' | 'marksheet' | 'single_marksheet'>('resultlist');
  const [marksheetLayoutMode, setMarksheetLayoutMode] = useState<'a4_one' | 'a4_two'>('a4_one');
  const [marksheetDetailMode, setMarksheetDetailMode] = useState<'detailed' | 'compact' | 'composite'>('detailed');
  const [pdfFormatSelection, setPdfFormatSelection] = useState<'compact' | 'breakdown'>('compact');
  const [selectedStudentForDownload, setSelectedStudentForDownload] = useState<any>(null);
  const [downloadAction, setDownloadAction] = useState<((lang: 'en' | 'bn') => Promise<void>) | null>(null);
  const [showSmartRemarksModal, setShowSmartRemarksModal] = useState(false);
  const [remarksMap, setRemarksMap] = useState<Record<string, { full_remark_bn: string; full_remark_en: string }>>({});

  // Dynamic config helper
  const config = React.useMemo(() => {
    let conf = madrasah?.config_json as any;
    if (typeof conf === 'string') {
      try {
        conf = JSON.parse(conf);
      } catch (e) {
        conf = {};
      }
    }
    return (typeof conf === 'object' && conf !== null) ? conf : {};
  }, [madrasah]);

  const resultSystem = config.result_system || 'grading';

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
      // Show legacy results without any academic_year_id only when viewing the active year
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
        
      if (data && data.config_json && data.config_json.school_final_results) {
         setResults(data.config_json.school_final_results);
      } else {
         const saved = localStorage.getItem(`final_results_${madrasah?.id}`);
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
    let query = supabase.from('exams').select('*').eq('class_id', classId);
    
    if (activeYear) {
      query = query.eq('academic_year_id', activeYear.id);
    } else {
      const yearStart = madrasah?.config_json?.academic_year_start;
      if (yearStart) {
        query = query.gte('created_at', yearStart);
      }
    }

    const { data } = await query;
    if (data) setAvailableExams(data);
  };

  const isNestedFinalResult = (res?: FinalResult | null): boolean =>
    Boolean(res?.exams?.some((e) => e.sourceType === 'final_result' || Boolean(e.finalResultId)));

  // Saved single-tier or nested Final Results available for the selected class (to combine into a Grand Final)
  const availableChildFinalResults = React.useMemo(() => {
    if (!selectedClassId) return [];
    return visibleResults.filter((r) => r.class_id === selectedClassId);
  }, [visibleResults, selectedClassId]);

  const applyPreset = (pattern: 'ct10_mt20_term70' | '20_20_60' | '25_25_50' | '50_50' | 'equal') => {
    if (availableExams.length === 0) return;
    if (pattern === 'ct10_mt20_term70') {
      const ctExam = availableExams.find((ex) => /\bct\b|class\s*test|শ্রেণি\s*অভীক্ষা/i.test(ex.exam_name || ''));
      const mtExam = availableExams.find((ex) => ex.id !== ctExam?.id && /\bmt\b|mid\s*term|model\s*test|মডেল\s*টেস্ট/i.test(ex.exam_name || ''));
      const termExam = availableExams.find((ex) => ex.id !== ctExam?.id && ex.id !== mtExam?.id && /term|annual|final|half|sem|বার্ষিক|সাময়িক|টার্ম/i.test(ex.exam_name || ''));
      if (ctExam && mtExam && termExam) {
        setSelectedExams([
          { examId: ctExam.id, weight: 10, sourceType: 'exam', examName: ctExam.exam_name },
          { examId: mtExam.id, weight: 20, sourceType: 'exam', examName: mtExam.exam_name },
          { examId: termExam.id, weight: 70, sourceType: 'exam', examName: termExam.exam_name },
        ]);
      } else {
        const weights = [10, 20, 70];
        const selected = availableExams.slice(0, 3).map((ex, i) => ({
          examId: ex.id,
          weight: weights[i] ?? 33.33,
          sourceType: 'exam' as const,
          examName: ex.exam_name
        }));
        setSelectedExams(selected);
      }
    } else if (pattern === '20_20_60') {
      const weights = [20, 20, 60];
      const selected = availableExams.slice(0, 3).map((ex, i) => ({
        examId: ex.id,
        weight: weights[i] || 33.33,
        sourceType: 'exam' as const,
        examName: ex.exam_name
      }));
      setSelectedExams(selected);
    } else if (pattern === '25_25_50') {
      const weights = [25, 25, 50];
      const selected = availableExams.slice(0, 3).map((ex, i) => ({
        examId: ex.id,
        weight: weights[i] || 33.33,
        sourceType: 'exam' as const,
        examName: ex.exam_name
      }));
      setSelectedExams(selected);
    } else if (pattern === '50_50') {
      const weights = [50, 50];
      const selected = availableExams.slice(0, 2).map((ex, i) => ({
        examId: ex.id,
        weight: weights[i] || 50,
        sourceType: 'exam' as const,
        examName: ex.exam_name
      }));
      setSelectedExams(selected);
    } else if (pattern === 'equal') {
      const equalWeight = Math.round((100 / availableExams.length) * 10) / 10;
      const selected = availableExams.map(ex => ({
        examId: ex.id,
        weight: equalWeight,
        sourceType: 'exam' as const,
        examName: ex.exam_name
      }));
      setSelectedExams(selected);
    }
  };

  const applyNestedTermPreset = (pattern: '25_25_50' | '50_50') => {
    if (availableChildFinalResults.length === 0) return;
    const weights = pattern === '25_25_50' ? [25, 25, 50] : [50, 50];
    const picked = availableChildFinalResults.slice(0, weights.length);
    setSelectedExams(
      picked.map((fr, idx) => ({
        examId: fr.id,
        finalResultId: fr.id,
        sourceType: 'final_result',
        examName: fr.title,
        weight: weights[idx] ?? 50
      }))
    );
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

    const newResult: FinalResult = {
      id: crypto.randomUUID(),
      institution_id: madrasah!.id,
      class_id: selectedClassId,
      title,
      created_at: new Date().toISOString(),
      ...(activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id
        ? { academic_year_id: activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id }
        : {}),
      exams: selectedExams.map(e => {
        if (e.sourceType === 'final_result') {
          const childRef = results.find(r => r.id === (e.finalResultId || e.examId));
          const fid = e.finalResultId || e.examId;
          return {
            id: crypto.randomUUID(),
            final_result_id: '',
            exam_id: fid,
            finalResultId: fid,
            sourceType: 'final_result' as const,
            examName: e.examName || childRef?.title || 'Term Final',
            weight: e.weight
          };
        }
        return {
          id: crypto.randomUUID(),
          final_result_id: '',
          exam_id: e.examId,
          sourceType: 'exam' as const,
          weight: e.weight,
          exam: availableExams.find(ex => ex.id === e.examId)
        };
      })
    } as FinalResult;

    const updated = [newResult, ...results];
    setResults(updated);
    
    // Save to DB
    if (madrasah?.id) {
      try {
        const { data: instData } = await supabase.from('institutions').select('config_json').eq('id', madrasah.id).single();
        const currentConfig = instData?.config_json || madrasah?.config_json || {};
        const newConfig = {
          ...currentConfig,
          school_final_results: updated,
        };
        await supabase.from('institutions').update({ config_json: newConfig }).eq('id', madrasah.id);
      } catch(err) {
         console.error("Error saving final results to db", err);
      }
    }

    localStorage.setItem(`final_results_${madrasah?.id}`, JSON.stringify(updated));
    setShowCreate(false);
    resetForm();
    setIsSaving(false);
  };

  const resetForm = () => {
    setTitle('');
    setSelectedClassId('');
    setSelectedExams([]);
    setAvailableExams([]);
    setCreateSourceTab('exams');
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
            school_final_results: updated,
          };
          await supabase.from('institutions').update({ config_json: newConfig }).eq('id', madrasah.id);
        } catch(err) {
           console.error("Error deleting final result", err);
        }
      }
      
      localStorage.setItem(`final_results_${madrasah?.id}`, JSON.stringify(updated));
    }
  };

  // Helper: fetch exact present & total working days per student (used for Landscape Progress Report SBA 2.d)
  const fetchAttendanceDaysMap = async (
    studentIds: string[],
    classId: string,
    resultYearId: string | null
  ): Promise<Record<string, { present: number; total: number }>> => {
    const out: Record<string, { present: number; total: number }> = {};
    if (!madrasah?.id || studentIds.length === 0) return out;
    try {
      const matchesActive = Boolean(resultYearId && activeYear?.id && String(resultYearId) === String(activeYear.id));
      const startDate = matchesActive ? activeYear?.start_date : null;
      const endDate = matchesActive ? activeYear?.end_date : null;
      const chunks: string[][] = [];
      for (let i = 0; i < studentIds.length; i += 100) {
        chunks.push(studentIds.slice(i, i + 100));
      }
      for (const chunk of chunks) {
        const { data } = await fetchAllPaginated(() => {
          let q = supabase
            .from('attendance')
            .select('student_id, status, date')
            .eq('institution_id', madrasah.id)
            .in('student_id', chunk);
          if (startDate && endDate) {
            q = q.gte('date', startDate).lte('date', endDate);
          } else if (resultYearId) {
            q = q.eq('academic_year_id', resultYearId);
          } else if (classId) {
            q = q.eq('class_id', classId);
          }
          return q;
        });
        (data || []).forEach((row: any) => {
          const sid = String(row?.student_id || '');
          if (!sid) return;
          if (!out[sid]) out[sid] = { present: 0, total: 0 };
          out[sid].total += 1;
          const st = String(row?.status || '').toLowerCase();
          if (st === 'present' || st === 'late' || st === 'half_day') {
            out[sid].present += st === 'half_day' ? 0.5 : 1;
          }
        });
      }
    } catch {
      // Non-blocking: blank printable boxes remain available on the Progress Report card
    }
    return out;
  };

  // Helper: compute clean sub-column labels for a child term in a Grand Final Progress Report
  const buildChildTermColumns = (
    termTitle: string,
    examMetaList: Array<{ examName: string; weight: number; fullMarks?: number }>
  ): Array<{
    key: string;
    label: string;
    examName: string;
    weight: number;
    mode: 'raw' | 'scaled' | 'weighted_single';
    isScaled?: boolean;
  }> => {
    const cols: Array<{
      key: string;
      label: string;
      examName: string;
      weight: number;
      mode: 'raw' | 'scaled' | 'weighted_single';
      isScaled?: boolean;
    }> = [];

    const fmtW = (w: number) => (Number.isInteger(w) ? String(w) : (Math.round(w * 10) / 10).toString());
    const abbreviate = (name: string) => {
      const clean = String(name || '').trim();
      if (/class\s*test|\bct\b/i.test(clean)) return 'CT';
      if (/model\s*test|\bmt\b|mid\s*term/i.test(clean)) return 'MT';
      if (/1st\s*term|first\s*term/i.test(clean)) return 'Term';
      if (/2nd\s*term|second\s*term/i.test(clean)) return 'Term';
      if (/3rd\s*term|third\s*term/i.test(clean)) return 'Term';
      if (/annual|final|year/i.test(clean)) return 'Term';
      if (/half/i.test(clean)) return 'Term';
      return clean.length > 8 ? clean.slice(0, 7) : clean;
    };

    examMetaList.forEach((ex, idx) => {
      const shortName = abbreviate(ex.examName);
      const fullMarksNum = Number(ex.fullMarks);
      const fullMatchesWeight =
        Number.isFinite(fullMarksNum) &&
        fullMarksNum > 0 &&
        ex.weight > 0 &&
        Math.abs(fullMarksNum - ex.weight) < 0.01;
      const isCtOrMt = /\bct\b|class\s*test|\bmt\b|mid\s*term|model\s*test/i.test(ex.examName || '');
      const isMainTermExam =
        !fullMatchesWeight &&
        !(isCtOrMt && ex.weight < 40) &&
        ((ex.weight >= 40 && ex.weight < 100) ||
          /term|annual|final|half|sem|বার্ষিক|সাময়িক|টার্ম/i.test(ex.examName || ''));

      if (isMainTermExam && ex.weight > 0 && ex.weight !== 100) {
        cols.push({
          key: `t_${termTitle}_${idx}_raw`,
          label: shortName,
          examName: ex.examName,
          weight: ex.weight,
          mode: 'raw',
        });
        cols.push({
          key: `t_${termTitle}_${idx}_pct`,
          label: `${fmtW(ex.weight)}%`,
          examName: ex.examName,
          weight: ex.weight,
          mode: 'scaled',
          isScaled: true,
        });
      } else {
        cols.push({
          key: `t_${termTitle}_${idx}_w`,
          label: ex.weight > 0 ? `${shortName} (${fmtW(ex.weight)})` : shortName,
          examName: ex.examName,
          weight: ex.weight,
          mode: 'weighted_single',
          isScaled: ex.weight > 0 && ex.weight < 100,
        });
      }
    });

    return cols;
  };

  // Pure recursive helper to compute a FinalResult dataset (supports both single-tier and nested Term-of-Terms)
  const computeFinalResultDataset = async (
    result: FinalResult,
    currentConfig: any,
    allResults: FinalResult[],
    visitedIds: Set<string>
  ): Promise<{ ranked: any[]; subjectList: string[] }> => {
    if (!madrasah) throw new Error('Institution not found');
    const normalizeSubjectKey = (name?: string | null) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const cleanSubjectDisplay = (name?: string | null) => String(name || '').trim().replace(/\s+/g, ' ');
    const roundOne = (n: number) => Math.round(n * 10) / 10;
    const roundTwo = (n: number) => Math.round(n * 100) / 100;
    const formatCleanMark = (n: number) => {
      const r = roundOne(n);
      return Number.isInteger(r) ? String(r) : r.toFixed(1);
    };
    const formatCleanTwo = (n: number) => {
      const r = roundTwo(n);
      return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/\.?0+$/, '');
    };
    const resolvedClassName = classes.find(c => c.id === result.class_id)?.class_name || '';

    // Check for nested Term-of-Terms Final Result
    const hasNestedSources = (result.exams || []).some(
      (e) => e.sourceType === 'final_result' || Boolean(e.finalResultId)
    );

    if (hasNestedSources) {
      if (visitedIds.has(result.id)) {
        throw new Error(`Circular Final Result reference detected: ${result.title}`);
      }
      const nextVisited = new Set(visitedIds);
      nextVisited.add(result.id);

      const childEntries = (result.exams || []).filter(
        (e) => e.sourceType === 'final_result' || Boolean(e.finalResultId)
      );

      // Compute every child Final Result recursively
      const computedChildren: Array<{
        cfg: FinalResultExam;
        childResult: FinalResult;
        weight: number;
        ranked: any[];
        subjectList: string[];
        subExamMeta: Array<{ examName: string; weight: number; fullMarks?: number }>;
      }> = [];

      for (const cfg of childEntries) {
        const fid = cfg.finalResultId || cfg.exam_id;
        const childRes = allResults.find((r) => r.id === fid);
        if (!childRes) {
          console.warn(`[FinalResults] Missing child Final Result ${fid} referenced by ${result.title}`);
          continue;
        }
        const computed = await computeFinalResultDataset(childRes, currentConfig, allResults, nextVisited);
        // Gather ordered constituent exams from child's computed termBreakdown (or child.exams metadata)
        const subExamMeta: Array<{ examName: string; weight: number; fullMarks?: number }> = [];
        const seenNames = new Set<string>();
        for (const std of computed.ranked) {
          const tb = std?.termBreakdown;
          if (!tb || typeof tb !== 'object') continue;
          for (const arr of Object.values(tb) as any[]) {
            if (!Array.isArray(arr)) continue;
            arr.forEach((entry: any) => {
              const nm = String(entry?.examName || '').trim();
              const k = normalizeSubjectKey(nm);
              if (nm && !seenNames.has(k)) {
                seenNames.add(k);
                subExamMeta.push({
                  examName: nm,
                  weight: Number(entry?.weight) || 0,
                  fullMarks: Number(entry?.fullMarks) > 0 ? Number(entry.fullMarks) : undefined,
                });
              }
            });
          }
          if (subExamMeta.length > 0) break;
        }
        if (subExamMeta.length === 0 && Array.isArray(childRes.exams)) {
          childRes.exams.forEach((ce) => {
            const nm = ce.examName || ce.exam?.exam_name || 'Exam';
            const k = normalizeSubjectKey(nm);
            if (!seenNames.has(k)) {
              seenNames.add(k);
              subExamMeta.push({ examName: nm, weight: Number(ce.weight) || 0 });
            }
          });
        }
        computedChildren.push({
          cfg,
          childResult: childRes,
          weight: Number(cfg.weight) || 0,
          ranked: computed.ranked,
          subjectList: computed.subjectList,
          subExamMeta,
        });
      }

      if (computedChildren.length === 0) {
        return { ranked: [], subjectList: [] };
      }

      // Union all subjects across child terms preserving order
      const uniqueSubjects = new Map<string, string>();
      computedChildren.forEach((ch) => {
        ch.subjectList.forEach((sub) => {
          const clean = cleanSubjectDisplay(sub);
          const k = normalizeSubjectKey(clean);
          if (k && !uniqueSubjects.has(k)) uniqueSubjects.set(k, clean);
        });
      });
      const subjectList = Array.from(uniqueSubjects.values());

      // Union all students across child terms (preserving latest info & roll sorting)
      const studentMap = new Map<string, any>();
      computedChildren.forEach((ch) => {
        ch.ranked.forEach((st) => {
          const sid = String(st.id || st.student_id || '');
          if (!sid) return;
          if (!studentMap.has(sid)) {
            studentMap.set(sid, { ...st });
          } else {
            // Merge profile fields without overwriting valid roll/name
            const existing = studentMap.get(sid);
            studentMap.set(sid, {
              ...existing,
              roll: st.roll ?? existing.roll,
              student_name: st.student_name || existing.student_name,
              photo_url: st.photo_url || existing.photo_url,
            });
          }
        });
      });
      const mergedStudents = Array.from(studentMap.values());
      const mergedStudentIds = mergedStudents.map((s) => String(s.id)).filter(Boolean);
      const resultYearId = (result as any).academic_year_id || activeYear?.id || currentConfig?.active_academic_year_id || null;

      // Optional: fetch exact attendance days (present / total) for SBA 2.d
      const attDaysMap = await fetchAttendanceDaysMap(mergedStudentIds, result.class_id, resultYearId);

      // Build column definitions per child term once
      const childColsList = computedChildren.map((ch) =>
        buildChildTermColumns(ch.cfg.examName || ch.childResult.title, ch.subExamMeta)
      );

      // Formula label e.g. "1st Term 25% + 2nd Term 25% + Annual 50%"
      const formulaLabel = computedChildren
        .map((ch) => {
          const label = (ch.cfg.examName || ch.childResult.title)
            .replace(/\bFinal\b/gi, '')
            .replace(/\bResult\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
          const wFmt = Number.isInteger(ch.weight) ? String(ch.weight) : ch.weight.toFixed(1).replace(/\.0$/, '');
          return `${label || 'Term'} ${wFmt}%`;
        })
        .join(' + ');

      const optTotalMode = currentConfig?.optional_subject_total_mode || 'include';

      const processed = mergedStudents.map((student) => {
        const sid = String(student.id);
        const studentMarks: Record<string, string> = {};
        const subjectDetails: Record<string, any> = {};
        const termBreakdown: Record<string, any[]> = {};

        let totalGrandSum = 0;
        let overallMaxMarks = 0;
        let hasFailedAny = false;
        let pointsSum = 0;
        let numMainSubjects = 0;

        // Build nestedTermBreakdown structure for CompositeProgressReportTemplate
        const nestedTermsData: CompositeTermData[] = computedChildren.map((ch, cIdx) => {
          const childStd = ch.ranked.find((s) => String(s.id || s.student_id) === sid);
          const colDefs = childColsList[cIdx];
          const subjectValues: Record<string, CompositeTermSubjectValue> = {};
          let termGrandTotal = 0;

          subjectList.forEach((sub) => {
            const subKey = normalizeSubjectKey(sub);
            const childTbMap = childStd?.termBreakdown || {};
            let childTbArr: any[] = [];
            for (const [k, v] of Object.entries(childTbMap)) {
              if (normalizeSubjectKey(k) === subKey && Array.isArray(v)) {
                childTbArr = v;
                break;
              }
            }

            const byCol: Record<string, number | string> = {};
            colDefs.forEach((cd) => {
              const targetExamKey = normalizeSubjectKey(cd.examName);
              const match = childTbArr.find((t: any) => normalizeSubjectKey(t?.examName) === targetExamKey);
              if (!match) {
                byCol[cd.key] = '-';
              } else if (cd.mode === 'raw') {
                byCol[cd.key] = roundTwo(parseFloat(String(match.rawMark ?? 0)) || 0);
              } else {
                byCol[cd.key] = roundTwo(parseFloat(String(match.weightedMark ?? 0)) || 0);
              }
            });

            // Child term total for this subject
            let childSubTotal = 0;
            const childDetMap = childStd?.subjectDetails || {};
            let matchedDet: any = null;
            for (const [k, v] of Object.entries(childDetMap)) {
              if (normalizeSubjectKey(k) === subKey) {
                matchedDet = v;
                break;
              }
            }
            if (matchedDet?.marks_obtained !== undefined) {
              childSubTotal = parseFloat(String(matchedDet.marks_obtained)) || 0;
            } else if (childStd?.marks?.[sub] !== undefined) {
              childSubTotal = parseFloat(String(childStd.marks[sub])) || 0;
            }
            childSubTotal = roundTwo(childSubTotal);
            termGrandTotal += childSubTotal;
            subjectValues[sub] = { byCol, total: childSubTotal };
          });

          const termColumns: CompositeTermColumn[] = colDefs.map((cd) => ({
            key: cd.key,
            label: cd.label,
            weight: cd.weight,
            isScaled: cd.isScaled,
          }));

          return {
            id: ch.childResult.id,
            title: ch.cfg.examName || ch.childResult.title,
            weight: ch.weight,
            columns: termColumns,
            subjectValues,
            grandTermTotal: roundTwo(termGrandTotal),
          };
        });

        // Calculate Grand Final marks, GPA, Grade, Pass/Fail per subject
        subjectList.forEach((sub) => {
          const subKey = normalizeSubjectKey(sub);
          let grandSubTotal = 0;
          let subFullMarks = 0;
          let subPassMarks = 0;
          let isOptional = false;
          const subTermBreakdown: any[] = [];

          computedChildren.forEach((ch, cIdx) => {
            const childStd = ch.ranked.find((s) => String(s.id || s.student_id) === sid);
            const childDetMap = childStd?.subjectDetails || {};
            let matchedDet: any = null;
            for (const [k, v] of Object.entries(childDetMap)) {
              if (normalizeSubjectKey(k) === subKey) {
                matchedDet = v;
                break;
              }
            }
            const childTermTotal = nestedTermsData[cIdx]?.subjectValues?.[sub]?.total ?? 0;
            const childFull = Number(matchedDet?.full_marks) > 0 ? Number(matchedDet.full_marks) : 100;
            const childPass = Number(matchedDet?.pass_marks) > 0 ? Number(matchedDet.pass_marks) : resolvePassMark(undefined, childFull);
            if (matchedDet?.is_optional) isOptional = true;

            const weightFactor = ch.weight / 100;
            const termContribution = childTermTotal * weightFactor;
            grandSubTotal += termContribution;
            subFullMarks += childFull * weightFactor;
            subPassMarks += childPass * weightFactor;

            subTermBreakdown.push({
              examName: ch.cfg.examName || ch.childResult.title,
              weight: ch.weight,
              rawMark: roundTwo(childTermTotal),
              fullMarks: roundOne(childFull),
              weightedMark: formatCleanTwo(termContribution),
            });
          });

          const roundedGrand = roundTwo(grandSubTotal);
          const effectiveFull = subFullMarks > 0 ? subFullMarks : 100;
          const effectivePass = subPassMarks > 0 ? subPassMarks : 33;
          const pct = effectiveFull > 0 ? (roundedGrand / effectiveFull) * 100 : 0;
          const failedSub = roundedGrand < effectivePass;
          const isOptionalEffectively = isOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');

          if (!isOptionalEffectively && failedSub) {
            hasFailedAny = true;
          }

          const gradeRes = getSubjectGradeAndPoint(pct, !failedSub);
          const gp = parseFloat(gradeRes.gpa);

          if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
            if (isOptional) {
              if (gp > 2) pointsSum += (gp - 2);
            } else {
              pointsSum += gp;
              numMainSubjects++;
            }
          } else {
            pointsSum += gp;
            numMainSubjects++;
          }

          if (isOptionalEffectively) {
            if (optTotalMode === 'bonus_above_40') {
              totalGrandSum += getOptionalBonusMarks(roundedGrand, effectiveFull);
            } else if (optTotalMode === 'include') {
              totalGrandSum += roundedGrand;
              overallMaxMarks += effectiveFull;
            }
          } else {
            totalGrandSum += roundedGrand;
            overallMaxMarks += effectiveFull;
          }

          studentMarks[sub] = formatCleanTwo(roundedGrand);
          termBreakdown[sub] = subTermBreakdown;
          subjectDetails[sub] = {
            full_marks: roundOne(effectiveFull),
            pass_marks: roundOne(effectivePass),
            marks_obtained: formatCleanTwo(roundedGrand),
            failed: failedSub,
            grade: gradeRes.grade,
            grade_point: gradeRes.gpa,
            is_optional: isOptionalEffectively,
          };
        });

        const finalPercentage = overallMaxMarks > 0 ? (totalGrandSum / overallMaxMarks) * 100 : 0;
        let finalGpa = '0.00';
        let finalGradeStr = 'F';

        if ((resultSystem === 'grading' || resultSystem === 'grading_optional' || resultSystem === 'high_school') && numMainSubjects > 0) {
          if (hasFailedAny) {
            finalGpa = '0.00';
            finalGradeStr = 'F';
          } else {
            let avgGp = pointsSum / numMainSubjects;
            if (avgGp > 5.0) avgGp = 5.0;
            finalGpa = avgGp.toFixed(2);
            const gpaVal = parseFloat(finalGpa);
            if (gpaVal >= 5.0) finalGradeStr = 'A+';
            else if (gpaVal >= 4.0) finalGradeStr = 'A';
            else if (gpaVal >= 3.5) finalGradeStr = 'A-';
            else if (gpaVal >= 3.0) finalGradeStr = 'B';
            else if (gpaVal >= 2.0) finalGradeStr = 'C';
            else if (gpaVal >= 1.0) finalGradeStr = 'D';
            else finalGradeStr = 'F';
          }
        } else if (hasFailedAny) {
          finalGpa = '0.00';
          finalGradeStr = 'F';
        } else {
          const { grade } = getGradeInfo(finalPercentage, false);
          finalGpa = (finalPercentage / 20).toFixed(2);
          finalGradeStr = grade;
        }

        // Attendance summary (days + average %)
        const attDays = attDaysMap[sid] || null;
        let attPct = 0;
        let hasAtt = false;
        if (attDays && attDays.total > 0) {
          attPct = roundOne((attDays.present / attDays.total) * 100);
          hasAtt = true;
        } else {
          let sumAtt = 0;
          let cntAtt = 0;
          computedChildren.forEach((ch) => {
            const cStd = ch.ranked.find((s) => String(s.id || s.student_id) === sid);
            if (cStd && cStd.attendance && cStd.attendance !== 'N/A') {
              const n = parseFloat(String(cStd.attendance).replace(/[^0-9.]/g, ''));
              if (Number.isFinite(n)) {
                sumAtt += n;
                cntAtt++;
              }
            }
          });
          if (cntAtt > 0) {
            attPct = roundOne(sumAtt / cntAtt);
            hasAtt = true;
          }
        }

        const nestedMetaBase: CompositeNestedMeta = {
          isNested: true,
          terms: nestedTermsData,
          formulaLabel,
        };

        return {
          ...student,
          classes: resolvedClassName ? { class_name: resolvedClassName } : (student as any).classes,
          class_name: resolvedClassName || (student as any).class_name || '',
          academic_year: activeYear?.year_name || (student as any).academic_year || '',
          marks: studentMarks,
          subjectDetails,
          termBreakdown,
          nestedTermBreakdown: nestedMetaBase,
          attendanceDays: attDays
            ? {
                present: Number.isInteger(attDays.present) ? attDays.present : roundOne(attDays.present),
                total: attDays.total,
              }
            : null,
          total: formatCleanTwo(totalGrandSum),
          total_full_marks: formatCleanMark(overallMaxMarks),
          average: finalPercentage.toFixed(1),
          gpa: finalGpa,
          grade: finalGradeStr,
          attendance: hasAtt ? `${Number.isInteger(attPct) ? attPct : attPct.toFixed(1)}%` : 'N/A',
          attendanceNumeric: attPct,
        };
      });

      // Compute class highest (max_no / class_highest) per subject across all students
      const maxNoBySubject: Record<string, string> = {};
      subjectList.forEach((sub) => {
        let maxVal = -1;
        processed.forEach((std) => {
          const val = parseFloat(std.marks?.[sub]);
          if (!Number.isNaN(val) && val > maxVal) maxVal = val;
        });
        if (maxVal >= 0) {
          maxNoBySubject[sub] = formatCleanTwo(maxVal);
        }
      });

      processed.forEach((std) => {
        if (std.nestedTermBreakdown) {
          std.nestedTermBreakdown.maxNoBySubject = maxNoBySubject;
        }
        subjectList.forEach((sub) => {
          if (std.subjectDetails?.[sub]) {
            std.subjectDetails[sub].max_no = maxNoBySubject[sub] ?? '-';
            std.subjectDetails[sub].class_highest = maxNoBySubject[sub] ?? '-';
          }
        });
      });

      // Sort & dense rank (same merit ranking rules as single-tier)
      const meritMode = (madrasah?.config_json as any)?.merit_ranking_mode || 'total_marks_first';
      processed.sort((a, b) => {
        const failedA = a.grade === 'F' || parseFloat(a.gpa) === 0;
        const failedB = b.grade === 'F' || parseFloat(b.gpa) === 0;
        if (!failedA && failedB) return -1;
        if (failedA && !failedB) return 1;

        if (meritMode === 'gpa_first') {
          const gpaDiff = (parseFloat(b.gpa) || 0) - (parseFloat(a.gpa) || 0);
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
          const totalDiff = parseFloat(b.total) - parseFloat(a.total);
          if (Math.abs(totalDiff) > 0.001) return totalDiff;
          const attDiff = (b.attendanceNumeric || 0) - (a.attendanceNumeric || 0);
          if (Math.abs(attDiff) > 0.001) return attDiff;
          return (parseInt(a.roll) || 0) - (parseInt(b.roll) || 0);
        } else if (meritMode === 'total_marks_first') {
          const totalDiff = parseFloat(b.total) - parseFloat(a.total);
          if (Math.abs(totalDiff) > 0.001) return totalDiff;
          const gpaDiff = (parseFloat(b.gpa) || 0) - (parseFloat(a.gpa) || 0);
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
          const attDiff = (b.attendanceNumeric || 0) - (a.attendanceNumeric || 0);
          if (Math.abs(attDiff) > 0.001) return attDiff;
          return (parseInt(a.roll) || 0) - (parseInt(b.roll) || 0);
        }
        const totalDiff = parseFloat(b.total) - parseFloat(a.total);
        if (Math.abs(totalDiff) > 0.001) return totalDiff;
        return (parseInt(a.roll) || 0) - (parseInt(b.roll) || 0);
      });

      let currentRank = 1;
      const ranked = processed.map((p, i) => {
        if (i > 0) {
          const prev = processed[i - 1];
          const failedPrev = prev.grade === 'F' || parseFloat(prev.gpa) === 0;
          const failedP = p.grade === 'F' || parseFloat(p.gpa) === 0;
          const isTie =
            meritMode === 'gpa_first' || meritMode === 'total_marks_first'
              ? failedPrev === failedP &&
                Math.abs((parseFloat(prev.gpa) || 0) - (parseFloat(p.gpa) || 0)) < 0.001 &&
                Math.abs(parseFloat(prev.total) - parseFloat(p.total)) < 0.001 &&
                Math.abs((prev.attendanceNumeric || 0) - (p.attendanceNumeric || 0)) < 0.001
              : failedPrev === failedP && Math.abs(parseFloat(prev.total) - parseFloat(p.total)) < 0.001;
          if (!isTie) currentRank++;
        }
        return { ...p, rank: currentRank };
      });

      return { ranked, subjectList };
    }

    // --- EXISTING SINGLE-TIER CALCULATION (unchanged behavior) ---
    // 1. Fetch Marks, Subjects, exam metadata (for academic_year_id)
    const examDataPromises = result.exams!.map(async (examCfg) => {
        const [{ data: marks }, { data: examSubjects }, examMetaRes] = await Promise.all([
          fetchAllPaginated(() =>
            supabase
              .from('exam_marks')
              .select('*, exam_subjects(id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id)')
              .eq('exam_id', examCfg.exam_id)
          ),
          supabase
            .from('exam_subjects')
            .select('id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id')
            .eq('exam_id', examCfg.exam_id),
          examCfg.exam?.academic_year_id && examCfg.exam?.exam_name
            ? Promise.resolve({ data: { exam_name: examCfg.exam.exam_name, academic_year_id: examCfg.exam.academic_year_id } })
            : supabase
                .from('exams')
                .select('exam_name, academic_year_id')
                .eq('id', examCfg.exam_id)
                .maybeSingle()
        ]);

        const examMeta = (examMetaRes as any)?.data;
        return {
          examId: examCfg.exam_id,
          examName: examCfg.exam?.exam_name || examMeta?.exam_name || 'Exam',
          academicYearId: examCfg.exam?.academic_year_id || examMeta?.academic_year_id || null,
          weight: examCfg.weight,
          marks: marks || [],
          subjects: examSubjects || []
        };
      });

      const examsData = await Promise.all(examDataPromises);
      const manualAttendanceConfig = currentConfig?.exam_manual_attendance || {};
      const configActiveYearId = currentConfig?.active_academic_year_id || madrasah?.config_json?.active_academic_year_id || null;

      // 2. Collect all distinct student_ids from constituent exams' marks & resolve historical roster
      const markStudentIds = Array.from(
        new Set(
          examsData.flatMap((e) => (e.marks || []).map((m: any) => m?.student_id)).filter(Boolean).map(String)
        )
      );
      const firstExamYearId = examsData.find((e) => e.academicYearId)?.academicYearId || null;
      const resultYearId = (result as any).academic_year_id || firstExamYearId || activeYear?.id || configActiveYearId || null;
      const isResultYearActive = isAcademicYearActive(resultYearId, activeYear, configActiveYearId);
      const targetClassName = classes.find((c) => c.id === result.class_id)?.class_name || '';

      const students = await resolveExamStudents({
        supabase,
        institutionId: madrasah.id,
        classId: result.class_id,
        className: targetClassName,
        academicYearId: resultYearId,
        isActiveYear: isResultYearActive,
        markStudentIds
      });

      if (!students || students.length === 0) {
        return { ranked: [], subjectList: [] };
      }

      // Fetch class attendance stats via paginated student_id query (avoids 1,000-row cap)
      let attStatsMap: Record<string, string> = {};
      try {
        const studentIds = students.map((s: any) => s.id).filter(Boolean);
        const matchesActiveYear = Boolean(resultYearId && activeYear?.id && String(resultYearId) === String(activeYear.id));
        attStatsMap = await fetchExamAttendanceStats({
          supabase,
          institutionId: madrasah.id,
          studentIds,
          classId: result.class_id,
          academicYearId: resultYearId,
          startDate: matchesActiveYear ? activeYear?.start_date : null,
          endDate: matchesActiveYear ? activeYear?.end_date : null,
          includePercentSign: false,
        });
      } catch (e) {
        console.error('Error fetching att stats in final results:', e);
      }

      // 3. Process Data
      // Collect unique subjects from exam subject definitions first, then marks (normalized against spaces/case)
      const uniqueSubjects = new Map<string, string>();
      examsData.forEach(e => {
        (e.subjects || []).forEach((s: any) => {
          const clean = cleanSubjectDisplay(s?.subject_name);
          const key = normalizeSubjectKey(clean);
          if (key && !uniqueSubjects.has(key)) uniqueSubjects.set(key, clean);
        });
        e.marks.forEach((m: any) => {
          const clean = cleanSubjectDisplay(m.exam_subjects?.subject_name);
          const key = normalizeSubjectKey(clean);
          if (key && !uniqueSubjects.has(key)) uniqueSubjects.set(key, clean);
        });
      });
      const subjectList = Array.from(uniqueSubjects.values());

      // Build cross-term paired subject mapping by normalized subject name (childKey -> parentKey)
      const childKeyToParentKey = new Map<string, string>();
      const parentKeyToChildKeys = new Map<string, Set<string>>();
      examsData.forEach(e => {
        const examSubById = new Map<string, any>();
        (e.subjects || []).forEach((s: any) => {
          if (s?.id) examSubById.set(String(s.id), s);
        });
        (e.marks || []).forEach((m: any) => {
          if (m?.exam_subjects?.id && !examSubById.has(String(m.exam_subjects.id))) {
            examSubById.set(String(m.exam_subjects.id), m.exam_subjects);
          }
        });
        examSubById.forEach((s: any) => {
          if (!s?.pair_with_id) return;
          const parent = examSubById.get(String(s.pair_with_id));
          if (!parent) return;
          const childKey = normalizeSubjectKey(s.subject_name);
          const parentKey = normalizeSubjectKey(parent.subject_name);
          if (!childKey || !parentKey || childKey === parentKey) return;
          if (!uniqueSubjects.has(childKey) || !uniqueSubjects.has(parentKey)) return;
          if (!childKeyToParentKey.has(childKey) && !childKeyToParentKey.has(parentKey)) {
            childKeyToParentKey.set(childKey, parentKey);
            if (!parentKeyToChildKeys.has(parentKey)) {
              parentKeyToChildKeys.set(parentKey, new Set<string>());
            }
            parentKeyToChildKeys.get(parentKey)!.add(childKey);
          }
        });
      });

      // (roundOne, formatCleanMark, resolvedClassName defined above in computeFinalResultDataset)

      // Calculate for each student
      const processed = students.map(student => {
        const studentMarks: any = {};
        const subjectDetails: Record<string, any> = {};
        const termBreakdown: any = {};
        let totalWeightedSum = 0;
        let overallMaxMarks = 0;
        let hasFailedAny = false;

        let pointsSum = 0;
        let numMainSubjects = 0;
        const optTotalMode = currentConfig?.optional_subject_total_mode || 'include';

        // Pass 1: Compute per-subject weighted marks and component totals (transparent per-paper display)
        const perSubjectStats = new Map<string, {
          sub: string;
          subKey: string;
          weightedSum: number;
          subjectMaxMarks: number;
          subjectPassMarks: number;
          weightedCq: number;
          weightedMcq: number;
          weightedPractical: number;
          weightedCt: number;
          weightedCtFull: number;
          weightedCqPass: number;
          weightedMcqPass: number;
          weightedPracticalPass: number;
          weightedCtPass: number;
          hasAnyCq: boolean;
          hasAnyMcq: boolean;
          hasAnyPractical: boolean;
          hasAnyCt: boolean;
          isOptional: boolean;
          subTerms: any[];
        }>();

        subjectList.forEach(sub => {
          const subKey = normalizeSubjectKey(sub);
          let weightedSum = 0;
          let subjectMaxMarks = 0;
          let subjectPassMarks = 0;
          let weightedCq = 0;
          let weightedMcq = 0;
          let weightedPractical = 0;
          let weightedCt = 0;
          let weightedCtFull = 0;
          let weightedCqPass = 0;
          let weightedMcqPass = 0;
          let weightedPracticalPass = 0;
          let weightedCtPass = 0;
          let hasAnyCq = false;
          let hasAnyMcq = false;
          let hasAnyPractical = false;
          let hasAnyCt = false;
          let isOptional = false;
          const subTerms: any[] = [];

          // Determine target full marks for this subject across selected exams (max full_marks, fallback 100)
          let targetFullMarks = 0;
          examsData.forEach(exam => {
            const sDef =
              (exam.subjects || []).find((s: any) => normalizeSubjectKey(s?.subject_name) === subKey) ||
              exam.marks.find((m: any) => normalizeSubjectKey(m.exam_subjects?.subject_name) === subKey)?.exam_subjects;
            if (!sDef) return;
            const fm = Number(sDef.full_marks) > 0 ? Number(sDef.full_marks) : 0;
            if (fm > targetFullMarks) targetFullMarks = fm;
          });
          if (targetFullMarks <= 0) targetFullMarks = 100;

          examsData.forEach(exam => {
            const subDef =
              (exam.subjects || []).find((s: any) => normalizeSubjectKey(s?.subject_name) === subKey) ||
              exam.marks.find((m: any) => normalizeSubjectKey(m.exam_subjects?.subject_name) === subKey)?.exam_subjects;
            if (!subDef) return;

            const termFullMarks = Number(subDef.full_marks) > 0 ? Number(subDef.full_marks) : targetFullMarks;
            const scaleRatio = termFullMarks > 0 ? (targetFullMarks / termFullMarks) : 1;
            const passMarks = resolvePassMark(subDef.pass_marks, termFullMarks);
            if (resultSystem === 'high_school') {
              const effectiveClassId = result.class_id || selectedClassId;
              const studentOptSubId =
                currentConfig?.class_student_optional_subjects?.[effectiveClassId]?.[student.id] ??
                currentConfig?.exam_student_optional_subjects?.[exam.examId]?.[student.id];
              if (studentOptSubId !== undefined) {
                const subObj =
                  (exam.subjects || []).find((s: any) => s.id === studentOptSubId) ||
                  examsData.flatMap((e: any) => e.subjects || []).find((s: any) => s.id === studentOptSubId);
                const matchesSubId = subDef?.id === studentOptSubId;
                if ((subObj && normalizeSubjectKey(subObj.subject_name) === subKey) || matchesSubId) {
                  isOptional = true;
                }
              } else if (subDef.is_optional) {
                isOptional = true;
              }
            } else if (subDef.is_optional) {
              isOptional = true;
            }

            const weightFactor = exam.weight / 100;
            const normalizedWeightFactor = scaleRatio * weightFactor;
            const maxContribution = targetFullMarks * weightFactor;
            const passContribution = (passMarks * scaleRatio) * weightFactor;

            subjectMaxMarks += maxContribution;
            subjectPassMarks += passContribution;

            if (Number(subDef.cq_pass_marks || 0) > 0) weightedCqPass += Number(subDef.cq_pass_marks) * normalizedWeightFactor;
            if (Number(subDef.mcq_pass_marks || 0) > 0) weightedMcqPass += Number(subDef.mcq_pass_marks) * normalizedWeightFactor;
            if (Number(subDef.practical_pass_marks || 0) > 0) weightedPracticalPass += Number(subDef.practical_pass_marks) * normalizedWeightFactor;
            if (Number(subDef.ct_full_marks || 0) > 0) weightedCtFull += Number(subDef.ct_full_marks) * normalizedWeightFactor;
            if (Number(subDef.ct_pass_marks || 0) > 0) weightedCtPass += Number(subDef.ct_pass_marks) * normalizedWeightFactor;

            const markEntry = exam.marks.find((m: any) =>
              m.student_id === student.id &&
              (m.subject_id === subDef.id || normalizeSubjectKey(m.exam_subjects?.subject_name) === subKey)
            );

            let obtained = 0;
            if (markEntry && markEntry.marks_obtained !== '' && markEntry.marks_obtained !== null && markEntry.marks_obtained !== undefined) {
               obtained = parseFloat(markEntry.marks_obtained) || 0;
            }
            if (markEntry) {
              if (markEntry.cq_marks !== '' && markEntry.cq_marks !== null && markEntry.cq_marks !== undefined) {
                hasAnyCq = true;
                weightedCq += (parseFloat(markEntry.cq_marks) || 0) * normalizedWeightFactor;
              }
              if (markEntry.mcq_marks !== '' && markEntry.mcq_marks !== null && markEntry.mcq_marks !== undefined) {
                hasAnyMcq = true;
                weightedMcq += (parseFloat(markEntry.mcq_marks) || 0) * normalizedWeightFactor;
              }
              if (markEntry.practical_marks !== '' && markEntry.practical_marks !== null && markEntry.practical_marks !== undefined) {
                hasAnyPractical = true;
                weightedPractical += (parseFloat(markEntry.practical_marks) || 0) * normalizedWeightFactor;
              }
              if (markEntry.ct_marks !== '' && markEntry.ct_marks !== null && markEntry.ct_marks !== undefined) {
                hasAnyCt = true;
                weightedCt += (parseFloat(markEntry.ct_marks) || 0) * normalizedWeightFactor;
              }
            }

            const contribution = (obtained * scaleRatio) * weightFactor;
            weightedSum += contribution;

            subTerms.push({
              examName: exam.examName,
              weight: exam.weight,
              rawMark: obtained,
              fullMarks: termFullMarks,
              weightedMark: formatCleanMark(contribution)
            });
          });

          const cleanWeighted = formatCleanMark(weightedSum);
          studentMarks[sub] = cleanWeighted;
          termBreakdown[sub] = subTerms;

          perSubjectStats.set(subKey, {
            sub,
            subKey,
            weightedSum,
            subjectMaxMarks,
            subjectPassMarks,
            weightedCq,
            weightedMcq,
            weightedPractical,
            weightedCt,
            weightedCtFull,
            weightedCqPass,
            weightedMcqPass,
            weightedPracticalPass,
            weightedCtPass,
            hasAnyCq,
            hasAnyMcq,
            hasAnyPractical,
            hasAnyCt,
            isOptional,
            subTerms
          });
        });

        // Pass 2: Evaluate pass/fail, combined component checks, GPA, and totals (evaluating paired subjects as ONE combined subject)
        const processedKeys = new Set<string>();

        subjectList.forEach(sub => {
          const subKey = normalizeSubjectKey(sub);
          if (processedKeys.has(subKey)) return;

          const parentKeyForChild = childKeyToParentKey.get(subKey);
          if (parentKeyForChild && perSubjectStats.has(parentKeyForChild)) {
            // Child paper will be evaluated together with its parent paper
            return;
          }

          const parentStats = perSubjectStats.get(subKey);
          if (!parentStats) return;

          const childKeys = Array.from(parentKeyToChildKeys.get(subKey) || []).filter(
            ck => perSubjectStats.has(ck) && !processedKeys.has(ck)
          );
          const groupItems = [parentStats, ...childKeys.map(ck => perSubjectStats.get(ck)!)];

          const groupWeightedSum = groupItems.reduce((sum, item) => sum + item.weightedSum, 0);
          const groupMaxMarks = groupItems.reduce((sum, item) => sum + item.subjectMaxMarks, 0);
          const groupPassMarks = groupItems.reduce((sum, item) => sum + item.subjectPassMarks, 0);
          const groupCq = groupItems.reduce((sum, item) => sum + item.weightedCq, 0);
          const groupMcq = groupItems.reduce((sum, item) => sum + item.weightedMcq, 0);
          const groupPractical = groupItems.reduce((sum, item) => sum + item.weightedPractical, 0);
          const groupCt = groupItems.reduce((sum, item) => sum + item.weightedCt, 0);
          const groupCqPass = groupItems.reduce((sum, item) => sum + item.weightedCqPass, 0);
          const groupMcqPass = groupItems.reduce((sum, item) => sum + item.weightedMcqPass, 0);
          const groupPracticalPass = groupItems.reduce((sum, item) => sum + item.weightedPracticalPass, 0);
          const groupCtPass = groupItems.reduce((sum, item) => sum + item.weightedCtPass, 0);
          const groupIsOptional = groupItems.some(item => item.isOptional);

          const isOptionalEffectively = groupIsOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');
          let subGrade = 'F';
          let subGp = '0.00';
          const compFail = resultSystem === 'high_school'
            ? getHighSchoolComponentFailureDetails(
                {
                  cq_pass_marks: groupCqPass > 0 ? groupCqPass : null,
                  mcq_pass_marks: groupMcqPass > 0 ? groupMcqPass : null,
                  practical_pass_marks: groupPracticalPass > 0 ? groupPracticalPass : null,
                  ct_pass_marks: groupCtPass > 0 ? groupCtPass : null
                },
                {
                  cq: groupCq,
                  mcq: groupMcq,
                  practical: groupPractical,
                  ct: groupCt
                }
              )
            : { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };

          let failedCombined = false;

          if (groupMaxMarks > 0) {
            const pct = (groupWeightedSum / groupMaxMarks) * 100;
            failedCombined = groupWeightedSum < groupPassMarks || compFail.anyFailed;

            if (!isOptionalEffectively && failedCombined) {
              hasFailedAny = true;
            }

            const gradeRes = getSubjectGradeAndPoint(pct, !failedCombined);
            subGrade = gradeRes.grade;
            subGp = gradeRes.gpa;
            const gp = parseFloat(subGp);

            if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
              if (groupIsOptional) {
                if (gp > 2) pointsSum += (gp - 2);
              } else {
                pointsSum += gp;
                numMainSubjects++;
              }
            } else {
              pointsSum += gp;
              numMainSubjects++;
            }
          }

          groupItems.forEach(item => {
            subjectDetails[item.sub] = {
              full_marks: roundOne(item.subjectMaxMarks > 0 ? item.subjectMaxMarks : 100),
              pass_marks: roundOne(item.subjectMaxMarks > 0 ? item.subjectPassMarks : 33),
              marks_obtained: formatCleanMark(item.weightedSum),
              cq_marks: item.hasAnyCq || item.weightedCqPass > 0 ? formatCleanMark(item.weightedCq) : null,
              mcq_marks: item.hasAnyMcq || item.weightedMcqPass > 0 ? formatCleanMark(item.weightedMcq) : null,
              practical_marks: item.hasAnyPractical || item.weightedPracticalPass > 0 ? formatCleanMark(item.weightedPractical) : null,
              ct_marks: item.hasAnyCt || item.weightedCtPass > 0 ? formatCleanMark(item.weightedCt) : null,
              ct_full_marks: item.weightedCtFull > 0 ? roundOne(item.weightedCtFull) : 0,
              cq_pass_marks: item.weightedCqPass > 0 ? roundOne(item.weightedCqPass) : null,
              mcq_pass_marks: item.weightedMcqPass > 0 ? roundOne(item.weightedMcqPass) : null,
              practical_pass_marks: item.weightedPracticalPass > 0 ? roundOne(item.weightedPracticalPass) : null,
              ct_pass_marks: item.weightedCtPass > 0 ? roundOne(item.weightedCtPass) : 0,
              cq_failed: compFail.cqFailed,
              mcq_failed: compFail.mcqFailed,
              practical_failed: compFail.practicalFailed,
              ct_failed: Boolean(compFail.ctFailed),
              failed: failedCombined,
              grade: subGrade,
              grade_point: subGp,
              is_optional: isOptionalEffectively
            };
            processedKeys.add(item.subKey);
          });

          if (isOptionalEffectively) {
            if (optTotalMode === 'bonus_above_40') {
              totalWeightedSum += getOptionalBonusMarks(groupWeightedSum, groupMaxMarks);
            } else if (optTotalMode === 'include') {
              totalWeightedSum += groupWeightedSum;
              overallMaxMarks += groupMaxMarks;
            }
            // default 'exclude': do not add 4th subject to totalWeightedSum or overallMaxMarks
          } else {
            totalWeightedSum += groupWeightedSum;
            overallMaxMarks += groupMaxMarks;
          }
        });

        const finalPercentage = overallMaxMarks > 0 ? (totalWeightedSum / overallMaxMarks) * 100 : 0;
        let finalGpa = '0.00';
        let finalGradeStr = 'F';

        if ((resultSystem === 'grading' || resultSystem === 'grading_optional' || resultSystem === 'high_school') && numMainSubjects > 0) {
           if (hasFailedAny) {
             finalGpa = '0.00';
             finalGradeStr = 'F';
           } else {
             let avgGp = pointsSum / numMainSubjects;
             if (avgGp > 5.0) avgGp = 5.0;
             finalGpa = avgGp.toFixed(2);
             
             // Dynamic Grade based on GPA
             const gpaVal = parseFloat(finalGpa);
             if (gpaVal >= 5.0) finalGradeStr = 'A+';
             else if (gpaVal >= 4.0) finalGradeStr = 'A';
             else if (gpaVal >= 3.5) finalGradeStr = 'A-';
             else if (gpaVal >= 3.0) finalGradeStr = 'B';
             else if (gpaVal >= 2.0) finalGradeStr = 'C';
             else if (gpaVal >= 1.0) finalGradeStr = 'D';
             else finalGradeStr = 'F';
           }
        } else {
           // Continuous GPA for other systems (Accurate GPA)
           if (hasFailedAny) {
             finalGpa = '0.00';
             finalGradeStr = 'F';
           } else {
             const { gpa, grade } = getGradeInfo(finalPercentage, false);
             // If the user wants "accurate" (continuous) GPA from percentage:
             const accurateGpa = (finalPercentage / 20).toFixed(2);
             finalGpa = accurateGpa;
             finalGradeStr = grade;
           }
        }

        // Calculate student attendance from constituent exams or fallback to class attendance stats
        let studentAttVal = 0;
        let foundManualExamAtt = false;
        let examAttSum = 0;
        let examAttCount = 0;

        (result.exams || []).forEach(ex => {
          const manualVal = manualAttendanceConfig?.[ex.exam_id]?.[student.id];
          if (manualVal !== undefined && manualVal !== null && String(manualVal).trim() !== '') {
            const numVal = parseFloat(String(manualVal).replace(/[^0-9.]/g, '')) || 0;
            examAttSum += numVal;
            examAttCount++;
            foundManualExamAtt = true;
          }
        });

        let hasAttendanceRecord = false;
        if (foundManualExamAtt && examAttCount > 0) {
          studentAttVal = examAttSum / examAttCount;
          hasAttendanceRecord = true;
        } else if (attStatsMap[student.id] !== undefined) {
          studentAttVal = parseFloat(attStatsMap[student.id]) || 0;
          hasAttendanceRecord = true;
        } else if (
          student.attendance !== undefined &&
          student.attendance !== null &&
          String(student.attendance).trim() !== '' &&
          String(student.attendance).trim() !== 'N/A'
        ) {
          studentAttVal = parseFloat(String(student.attendance).replace(/[^0-9.]/g, '')) || 0;
          hasAttendanceRecord = true;
        }

        const parsedAtt = roundOne(studentAttVal);
        const formattedAttDisplay = hasAttendanceRecord
          ? `${Number.isInteger(parsedAtt) ? parsedAtt : parsedAtt.toFixed(1)}%`
          : 'N/A';

        return {
          ...student,
          classes: resolvedClassName ? { class_name: resolvedClassName } : (student as any).classes,
          class_name: resolvedClassName || (student as any).class_name || '',
          academic_year: activeYear?.year_name || (student as any).academic_year || '',
          marks: studentMarks,
          subjectDetails,
          termBreakdown,
          total: formatCleanMark(totalWeightedSum),
          total_full_marks: formatCleanMark(overallMaxMarks),
          average: finalPercentage.toFixed(1),
          gpa: finalGpa,
          grade: finalGradeStr,
          attendance: formattedAttDisplay,
          attendanceNumeric: parsedAtt
        };
      });

      // Compute class highest per subject and attach to every student's subjectDetails
      const subjectHighestMap: Record<string, string> = {};
      subjectList.forEach(sub => {
        let maxVal = -1;
        processed.forEach(std => {
          const val = parseFloat(std.marks?.[sub]);
          if (!Number.isNaN(val) && val > maxVal) maxVal = val;
        });
        if (maxVal >= 0) {
          subjectHighestMap[sub] = formatCleanMark(maxVal);
        }
      });
      processed.forEach(std => {
        subjectList.forEach(sub => {
          if (std.subjectDetails?.[sub]) {
            std.subjectDetails[sub].class_highest = subjectHighestMap[sub] ?? '-';
            std.subjectDetails[sub].max_no = subjectHighestMap[sub] ?? '-';
          }
        });
      });

      const meritMode = (madrasah?.config_json as any)?.merit_ranking_mode || 'total_marks_first';

      // Sort by Pass Status, Total Marks, GPA, and Attendance
      processed.sort((a, b) => {
        const failedA = a.grade === 'F' || parseFloat(a.gpa) === 0;
        const failedB = b.grade === 'F' || parseFloat(b.gpa) === 0;
        if (!failedA && failedB) return -1;
        if (failedA && !failedB) return 1;

        if (meritMode === 'gpa_first') {
          // 1. GPA
          const gpaA = parseFloat(a.gpa) || 0;
          const gpaB = parseFloat(b.gpa) || 0;
          const gpaDiff = gpaB - gpaA;
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

          // 2. Total Marks
          const totalDiff = parseFloat(b.total) - parseFloat(a.total);
          if (Math.abs(totalDiff) > 0.001) return totalDiff;

          // 3. Attendance (Hajira)
          const attA = typeof a.attendance === 'number' ? a.attendance : (parseFloat(String(a.attendance || '0').replace(/[^0-9.]/g, '')) || 0);
          const attB = typeof b.attendance === 'number' ? b.attendance : (parseFloat(String(b.attendance || '0').replace(/[^0-9.]/g, '')) || 0);
          const attDiff = attB - attA;
          if (Math.abs(attDiff) > 0.001) return attDiff;

          // 4. Roll Order
          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        } else if (meritMode === 'total_marks_first') {
          // 1. Total Marks
          const totalDiff = parseFloat(b.total) - parseFloat(a.total);
          if (Math.abs(totalDiff) > 0.001) return totalDiff;

          // 2. GPA
          const gpaA = parseFloat(a.gpa) || 0;
          const gpaB = parseFloat(b.gpa) || 0;
          const gpaDiff = gpaB - gpaA;
          if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

          // 3. Attendance (Hajira)
          const attA = typeof a.attendance === 'number' ? a.attendance : (parseFloat(String(a.attendance || '0').replace(/[^0-9.]/g, '')) || 0);
          const attB = typeof b.attendance === 'number' ? b.attendance : (parseFloat(String(b.attendance || '0').replace(/[^0-9.]/g, '')) || 0);
          const attDiff = attB - attA;
          if (Math.abs(attDiff) > 0.001) return attDiff;

          // 4. Roll Order
          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        } else {
          const totalDiff = parseFloat(b.total) - parseFloat(a.total);
          if (Math.abs(totalDiff) > 0.001) return totalDiff;

          const rollA = parseInt(a.roll) || 0;
          const rollB = parseInt(b.roll) || 0;
          return rollA - rollB;
        }
      });
      
      // Add Rank with tie-handling (Dense Ranking)
      let currentRank = 1;
      const ranked = processed.map((p, i) => {
        if (i > 0) {
          const prev = processed[i - 1];
          const failedPrev = prev.grade === 'F' || parseFloat(prev.gpa) === 0;
          const failedP = p.grade === 'F' || parseFloat(p.gpa) === 0;

          let isTie = false;
          if (meritMode === 'gpa_first' || meritMode === 'total_marks_first') {
            const attPrev = typeof prev.attendance === 'number' ? prev.attendance : (parseFloat(String(prev.attendance || '0').replace(/[^0-9.]/g, '')) || 0);
            const attP = typeof p.attendance === 'number' ? p.attendance : (parseFloat(String(p.attendance || '0').replace(/[^0-9.]/g, '')) || 0);

            isTie = (
              failedPrev === failedP &&
              Math.abs((parseFloat(prev.gpa) || 0) - (parseFloat(p.gpa) || 0)) < 0.001 &&
              Math.abs(parseFloat(prev.total) - parseFloat(p.total)) < 0.001 &&
              Math.abs(attPrev - attP) < 0.001
            );
          } else {
            isTie = (
              failedPrev === failedP &&
              Math.abs(parseFloat(prev.total) - parseFloat(p.total)) < 0.001
            );
          }

          if (!isTie) {
            currentRank++;
          }
        }
        return { ...p, rank: currentRank };
      });

      return { ranked, subjectList };
  };

  const calculateResult = async (result: FinalResult) => {
    setResultLoading(true);
    try {
      if (!madrasah) throw new Error('Institution not found');
      const { data: instRes } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', madrasah.id)
        .single();
      const currentConfig = instRes?.config_json || madrasah.config_json || {};

      const { ranked, subjectList } = await computeFinalResultDataset(
        result,
        currentConfig,
        results,
        new Set<string>()
      );

      setSubjects(subjectList);

      // Attach any saved smart remarks for this final result
      const savedRemarksForExam = currentConfig?.smart_remarks?.[result.id] || {};
      if (savedRemarksForExam && Object.keys(savedRemarksForExam).length > 0) {
        setRemarksMap(savedRemarksForExam);
      }

      // Attach attendanceDays for single-tier Final Results too if not already populated (for Landscape Progress Report)
      let attDaysFallback: Record<string, { present: number; total: number }> = {};
      if (ranked.length > 0 && !ranked[0]?.attendanceDays) {
        const sIds = ranked.map((s) => String(s.id)).filter(Boolean);
        attDaysFallback = await fetchAttendanceDaysMap(
          sIds,
          result.class_id,
          (result as any).academic_year_id || activeYear?.id || currentConfig?.active_academic_year_id || null
        );
      }

      const finalRows = ranked.map((p) => {
        const r = savedRemarksForExam[p.student_id] || savedRemarksForExam[p.id];
        const days = p.attendanceDays || attDaysFallback[String(p.id)] || null;
        return {
          ...p,
          attendanceDays: days,
          smart_remarks: r?.full_remark_bn || r?.full_remark_en || p.smart_remarks,
          teacher_remarks: r?.full_remark_bn || r?.full_remark_en || p.teacher_remarks,
        };
      });

      setCalculatedData(finalRows);
    } catch (error: any) {
      console.error(error);
      alert(error?.message || 'Error calculating results');
    }
    setResultLoading(false);
  };

  const getGradeInfo = (percentage: number, hasFailed: boolean) => {
    if (hasFailed) return { gpa: '0.00', grade: 'F' };
    if (percentage >= 80) return { gpa: '5.00', grade: 'A+' };
    if (percentage >= 70) return { gpa: '4.00', grade: 'A' };
    if (percentage >= 60) return { gpa: '3.50', grade: 'A-' };
    if (percentage >= 50) return { gpa: '3.00', grade: 'B' };
    if (percentage >= 40) return { gpa: '2.00', grade: 'C' };
    if (percentage >= 33) return { gpa: '1.00', grade: 'D' };
    return { gpa: '0.00', grade: 'F' };
  };

  const handleDownloadPDF = async (downloadLang: 'en' | 'bn' = lang, withBreakdown: boolean = false) => {
    if (!viewResult || !madrasah) return;

    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      await generateFinalResultPDF(
          viewResult.title,
          classes.find(c => c.id === viewResult.class_id)?.class_name || '',
          subjects,
          calculatedData,
          madrasah,
          downloadLang,
          (p) => setDownloadProgress(p),
          withBreakdown,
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

  const handleDownloadCompositeProgressReport = async (
    student: any,
    downloadLang: 'en' | 'bn' = lang
  ) => {
    if (!viewResult || !madrasah) return;
    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      const className = classes.find(c => c.id === viewResult.class_id)?.class_name || '';
      await generateCompositeProgressReportPDF(
        student,
        viewResult.title,
        subjects,
        madrasah,
        downloadLang,
        (p) => setDownloadProgress(p),
        {
          classId: viewResult.class_id,
          className,
          academicYear: activeYear?.year_name || '',
          nestedMeta: student?.nestedTermBreakdown || null,
          attendanceDays: student?.attendanceDays || null,
        }
      );
    } catch (error) {
      console.error('Progress Report Download error:', error);
      alert('Error downloading Progress Report');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleMassCompositeProgressReport = async (
    downloadLang: 'en' | 'bn' = lang
  ) => {
    if (!viewResult || !madrasah || calculatedData.length === 0) return;
    setIsDownloading(true);
    setDownloadProgress(0);
    try {
      const className = classes.find(c => c.id === viewResult.class_id)?.class_name || '';
      await generateMassCompositeProgressReportPDF(
        calculatedData,
        viewResult.title,
        subjects,
        madrasah,
        downloadLang,
        (p) => setDownloadProgress(p),
        {
          classId: viewResult.class_id,
          className,
          academicYear: activeYear?.year_name || '',
        }
      );
    } catch (error) {
      console.error('Mass Progress Report Download error:', error);
      alert('Error downloading Progress Reports');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleDownloadIndividualPDF = async (
    student: any,
    downloadLang: 'en' | 'bn' = lang,
    includeTermBreakdown: boolean = marksheetDetailMode === 'detailed'
  ) => {
    if (!viewResult || !madrasah) return;
    if (marksheetDetailMode === 'composite') {
      await handleDownloadCompositeProgressReport(student, downloadLang);
      return;
    }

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
            academicYear: activeYear?.year_name || '',
            includeTermBreakdown
          }
      );
    } catch (error) {
      console.error('Download error:', error);
      alert('Error downloading Mark Sheet');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  const handleMassDownloadMarksheets = async (
    downloadLang: 'en' | 'bn' = lang,
    layoutMode: 'a4_two' | 'a4_one' = marksheetLayoutMode,
    includeTermBreakdown: boolean = marksheetDetailMode === 'detailed'
  ) => {
    if (!viewResult || !madrasah || calculatedData.length === 0) return;
    if (marksheetDetailMode === 'composite') {
      await handleMassCompositeProgressReport(downloadLang);
      return;
    }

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
          academicYear: activeYear?.year_name || '',
          includeTermBreakdown
        }
      );
    } catch (error) {
      console.error('Mass Download error:', error);
      alert('Error downloading Mark Sheets');
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20">
      {/* Loading Overlay */}
      {(resultLoading || isDownloading) && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[3000] flex items-center justify-center p-4">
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
                  strokeDashoffset={263.89 * (1 - (isDownloading ? downloadProgress : 0) / 100)} 
                  strokeLinecap="round" 
                  stroke="currentColor" 
                  fill="transparent" 
                  r="42" 
                  cx="50" 
                  cy="50" 
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center font-black text-xl dark:text-white">
                {isDownloading ? `${downloadProgress}%` : <Loader2 className="animate-spin" />}
              </div>
            </div>
            <h3 className="text-xl font-black mb-2 dark:text-white">
              {isDownloading ? (lang === 'bn' ? 'ফাইল তৈরি হচ্ছে...' : 'Generating File...') : (lang === 'bn' ? 'অপেক্ষা করুন...' : 'Please Wait...')}
            </h3>
            <p className="text-slate-500 text-sm">
              {isDownloading 
                ? (lang === 'bn' ? 'দয়া করে কিছুক্ষণ অপেক্ষা করুন।' : 'Please wait while we prepare your document.')
                : (lang === 'bn' ? 'দয়া করে কিছুক্ষণ অপেক্ষা করুন।' : 'Please wait a moment.')}
            </p>
          </div>
        </div>
      )}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 px-1">
        <div className="flex items-center gap-3">
          <button onClick={viewResult ? () => setViewResult(null) : onBack} className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center border transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700' : 'bg-blue-50 border-blue-100 text-[#2563EB] hover:bg-blue-100'}`}>
            <ArrowLeft size={20}/>
          </button>
          <div>
            <h1 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} font-noto`}>
              {viewResult ? viewResult.title : 'Final Results'}
            </h1>
            {viewResult && (
              <p className="text-xs text-slate-400 font-bold">
                {classes.find(c => c.id === viewResult.class_id)?.class_name} • {viewResult.exams?.length} {lang === 'bn' ? 'টি পরীক্ষা' : 'Exams'}
              </p>
            )}
          </div>
        </div>
        {!viewResult && (
          <button onClick={() => setShowCreate(true)} className="w-10 h-10 bg-[#2563EB] text-white rounded-xl shadow-premium flex items-center justify-center active:scale-95 transition-all">
            <Plus size={20}/>
          </button>
        )}
        {viewResult && (
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {/* Quick Detailed vs Compact Marksheet Toggle */}
            <div className={`h-11 flex items-center p-1 rounded-xl border text-[11px] font-black ${
              madrasah?.theme === 'dark'
                ? 'bg-slate-800 border-slate-700'
                : 'bg-slate-100 border-slate-200'
            }`}>
              <button
                type="button"
                onClick={() => setMarksheetDetailMode('detailed')}
                className={`h-full px-3 rounded-lg transition-all whitespace-nowrap ${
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
                className={`h-full px-3 rounded-lg transition-all whitespace-nowrap ${
                  marksheetDetailMode === 'compact'
                    ? 'bg-slate-700 text-white shadow-sm dark:bg-slate-600'
                    : (madrasah?.theme === 'dark' ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                }`}
              >
                {lang === 'bn' ? 'সংক্ষিপ্ত' : 'Compact'}
              </button>
              <button
                type="button"
                onClick={() => setMarksheetDetailMode('composite')}
                className={`h-full px-3 rounded-lg transition-all whitespace-nowrap ${
                  marksheetDetailMode === 'composite'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : (madrasah?.theme === 'dark' ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900')
                }`}
                title="Landscape A4 Composite Progress Report Card"
              >
                {lang === 'bn' ? 'প্রোগ্রেস রিপোর্ট' : 'Progress Card'}
              </button>
            </div>

            <button 
              onClick={() => setShowBreakdown(!showBreakdown)}
              className={`h-11 px-3 sm:px-4 rounded-xl flex items-center justify-center gap-2 font-black text-xs transition-all border ${
                showBreakdown 
                  ? 'bg-purple-600 text-white border-purple-600 shadow-md' 
                  : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-purple-400 border-slate-700 hover:bg-slate-700' : 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100 shadow-sm')
              }`}
              title="Toggle Term Breakdown View"
            >
              <SlidersHorizontal size={16} />
              <span className="truncate">{showBreakdown ? (lang === 'bn' ? 'সংক্ষিপ্ত ভিউ' : 'Compact View') : (lang === 'bn' ? 'টার্মভিত্তিক ব্রেকডাউন' : 'Term Breakdown')}</span>
            </button>

            <button 
              onClick={() => {
                setDownloadModalType('marksheet');
                setShowDownloadLangModal(true);
              }} 
              className={`h-11 px-3 sm:px-4 rounded-xl flex items-center justify-center gap-2 font-black text-xs transition-all border ${
                madrasah?.theme === 'dark' ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 shadow-sm'
              }`}
              title="Download All Marksheets"
            >
              <FileText size={16} />
              <span className="truncate">{lang === 'bn' ? 'সকল মার্কশীট' : 'All Marksheets'}</span>
            </button>

            <button 
              onClick={() => {
                setDownloadModalType('resultlist');
                setShowDownloadLangModal(true);
              }} 
              className="h-11 px-4 bg-[#2563EB] text-white rounded-xl shadow-premium flex items-center justify-center gap-2 font-black text-xs active:scale-95 transition-all hover:bg-blue-700"
              title="Download Result List PDF"
            >
              <Download size={16}/>
              <span className="truncate">{lang === 'bn' ? 'রেজাল্ট শীট PDF' : 'Result Sheet PDF'}</span>
            </button>
          </div>
        )}
      </div>

      {!viewResult && (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {loading ? (
            <div className="col-span-full flex justify-center py-10"><Loader2 className="animate-spin text-[#2563EB]" /></div>
          ) : visibleResults.length === 0 ? (
            <div className="col-span-full text-center py-20 text-slate-400">
              {lang === 'bn' ? 'এখনো কোনো চূড়ান্ত ফলাফল তৈরি করা হয়নি।' : 'No final results created yet.'}
            </div>
          ) : (
            visibleResults.map(result => (
              <div key={result.id} className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-5 rounded-[2rem] border shadow-bubble flex items-center justify-between`}>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className={`text-lg font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} font-noto`}>{result.title}</h3>
                    {isNestedFinalResult(result) && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                        {lang === 'bn' ? 'গ্র্যান্ড ফাইনাল' : 'Grand Final'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 font-bold mt-1">
                    {classes.find(c => c.id === result.class_id)?.class_name} • {result.exams?.length}{' '}
                    {isNestedFinalResult(result)
                      ? (lang === 'bn' ? 'টি টার্ম' : 'Terms')
                      : (lang === 'bn' ? 'টি পরীক্ষা' : 'Exams')}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setViewResult(result)} className="w-10 h-10 bg-blue-50 text-[#2563EB] rounded-xl flex items-center justify-center border border-blue-100">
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
            <div className="flex justify-center py-20"><Loader2 className="animate-spin text-[#2563EB]" size={40} /></div>
          ) : (() => {
            const hasActiveBreakdown = showBreakdown && termLegendItems.length > 0;
            const isDark = madrasah?.theme === 'dark';
            return (
            <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} p-4 sm:p-5 rounded-[2.5rem] shadow-bubble border space-y-3`}>
              {/* Top Term Legend Bar (shown once when term breakdown is active) */}
              {hasActiveBreakdown && (
                <div className={`px-4 py-2.5 rounded-2xl border flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-bold ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}>
                  {termLegendItems.map((item, idx) => (
                    <React.Fragment key={`${item.examName}-${idx}`}>
                      {idx > 0 && <span className="text-slate-400">•</span>}
                      <span className="whitespace-nowrap">
                        {item.examName}{' '}
                        <span className={isDark ? 'text-blue-400 font-black' : 'text-blue-700 font-black'}>
                          ({toDisplayNum(item.weight)}%)
                        </span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto no-scrollbar">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={`border-b ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                    <th className="py-3 text-[10px] font-black text-slate-400 uppercase pr-3 align-middle whitespace-nowrap">Rank</th>
                    <th className="py-3 text-[10px] font-black text-slate-400 uppercase pr-3 align-middle whitespace-nowrap">Roll/Name</th>
                    {subjects.map(s => (
                      <th
                        key={s}
                        className="py-2.5 px-2 text-[10px] font-black text-slate-400 uppercase text-center align-middle min-w-[90px]"
                      >
                        {s}
                      </th>
                    ))}
                    <th className="py-3 px-2 text-[10px] font-black text-blue-400 uppercase text-center align-middle whitespace-nowrap">Total</th>
                    <th className="py-3 px-2 text-[10px] font-black text-purple-400 uppercase text-center align-middle whitespace-nowrap">GPA</th>
                    <th className="py-3 px-2 text-[10px] font-black text-emerald-400 uppercase text-center align-middle whitespace-nowrap">Grade</th>
                    <th className="py-3 px-2 text-[10px] font-black text-amber-500 uppercase text-center align-middle whitespace-nowrap">{lang === 'bn' ? 'উপস্থিতি' : 'Att.'}</th>
                    <th className="py-3 px-2 text-[10px] font-black text-slate-400 uppercase text-center align-middle whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {calculatedData.map((student) => (
                    <tr key={student.id} className={`border-b ${isDark ? 'border-slate-800/60 hover:bg-slate-800/30' : 'border-slate-100 hover:bg-slate-50/60'} last:border-0 transition-colors`}>
                      <td className={`py-3 pr-3 font-black whitespace-nowrap ${isDark ? 'text-blue-400' : 'text-[#2563EB]'}`}>#{student.rank}</td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-col">
                          <span className="text-[10px] font-black text-slate-400 leading-none mb-0.5">Roll: {student.roll}</span>
                          <span className={`font-black ${isDark ? 'text-slate-200' : 'text-[#1E3A8A]'} text-xs font-noto truncate max-w-[140px]`}>{student.student_name}</span>
                        </div>
                      </td>
                      {subjects.map(sub => {
                        const det = student.subjectDetails?.[sub];
                        const isSubFailed = Boolean(det?.failed) || det?.grade === 'F';
                        const failedParts: string[] = [];
                        if (det?.cq_failed) failedParts.push('CQ');
                        if (det?.mcq_failed) failedParts.push('MCQ');
                        if (det?.practical_failed) failedParts.push('PR');
                        if (det?.ct_failed) failedParts.push('CT');
                        const subTerms = Array.isArray(student.termBreakdown?.[sub]) ? student.termBreakdown[sub] : [];
                        return (
                          <td key={sub} className={`py-3 px-2 text-center align-middle ${isSubFailed ? 'bg-red-50/60 dark:bg-red-950/20' : ''}`}>
                            <div className="flex flex-col items-center">
                              {hasActiveBreakdown && subTerms.length > 0 ? (
                                <>
                                  <div className="flex flex-col gap-0.5 w-full mb-1">
                                    {subTerms.map((tb: any, ti: number) => (
                                      <div key={ti} className="flex items-center justify-between gap-1.5 text-[10px] leading-tight">
                                        <span className="font-bold text-slate-400">T{ti + 1}:</span>
                                        <span className={`font-mono font-semibold ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                                          {tb?.weightedMark !== undefined && tb?.weightedMark !== null && tb?.weightedMark !== '' ? tb.weightedMark : '-'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                  <div className={`w-full border-t ${isDark ? 'border-slate-700' : 'border-slate-200'} pt-0.5 font-black text-xs ${isSubFailed ? 'text-red-600 dark:text-red-400' : (isDark ? 'text-blue-300' : 'text-[#2563EB]')}`}>
                                    {student.marks[sub] || '-'}
                                  </div>
                                </>
                              ) : (
                                <span className={`font-black text-xs ${isSubFailed ? 'text-red-600 dark:text-red-400' : (isDark ? 'text-slate-300' : 'text-slate-700')}`}>
                                  {student.marks[sub] || '-'}
                                </span>
                              )}
                              {isSubFailed && (
                                <span className="text-[9px] font-black text-red-600 dark:text-red-400 bg-red-100 dark:bg-red-950/70 px-1 rounded mt-0.5">
                                  {failedParts.length > 0 ? `F (${failedParts.join('/')})` : 'F'}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      <td className={`py-3 px-2 text-center font-black whitespace-nowrap ${isDark ? 'text-blue-400' : 'text-[#2563EB]'} text-xs`}>{student.total}</td>
                      <td className={`py-3 px-2 text-center font-black whitespace-nowrap text-xs ${student.grade === 'F' ? 'text-red-600 dark:text-red-400' : 'text-purple-600'}`}>{student.gpa}</td>
                      <td className={`py-3 px-2 text-center font-black whitespace-nowrap text-xs ${student.grade === 'F' ? 'text-red-600 dark:text-red-400' : 'text-emerald-500'}`}>{student.grade}</td>
                      <td className={`py-3 px-2 text-center font-black whitespace-nowrap text-xs ${student.attendance && student.attendance !== 'N/A' ? (isDark ? 'text-amber-400' : 'text-amber-600') : 'text-slate-400'}`}>
                        {student.attendance && student.attendance !== 'N/A' ? student.attendance : '0%'}
                      </td>
                      <td className="py-3 px-2 text-center">
                        <button 
                          onClick={() => {
                            setSelectedStudentForDownload(student);
                            setDownloadModalType('single_marksheet');
                            setShowDownloadLangModal(true);
                          }}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all mx-auto ${isDark ? 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700' : 'bg-slate-50 text-slate-500 border border-slate-200 hover:bg-blue-50 hover:text-blue-600'}`}
                          title="Download Mark Sheet"
                        >
                          <FileText size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
            );
          })()}
        </div>
      )}

      {/* Modals */}
      {showDownloadLangModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-[1100] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border border-slate-800' : 'bg-white'} rounded-[2.5rem] p-6 sm:p-8 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200`}>
            <div className={`w-14 h-14 ${madrasah?.theme === 'dark' ? 'bg-blue-500/10' : 'bg-blue-50'} rounded-full flex items-center justify-center mx-auto mb-4`}>
              <Download className="text-blue-600" size={28} />
            </div>
            
            <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'} mb-1 text-center`}>
              {downloadModalType === 'resultlist' 
                ? (lang === 'bn' ? 'রেজাল্ট শীট PDF ডাউনলোড' : 'Download Result Sheet PDF')
                : downloadModalType === 'marksheet'
                ? (lang === 'bn' ? 'সকল মার্কশীট ডাউনলোড' : 'Download All Marksheets')
                : (lang === 'bn' ? 'মার্কশীট ডাউনলোড' : 'Download Marksheet')}
            </h3>
            <p className="text-slate-400 text-center text-xs font-bold mb-6">
              {lang === 'bn' ? 'অপশন ও ভাষা নির্বাচন করুন' : 'Select options and language'}
            </p>

            {/* Format selection if downloading result list */}
            {downloadModalType === 'resultlist' && (
              <div className="mb-6 space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1">
                  {lang === 'bn' ? '১. PDF ফরমেট সিলেক্ট করুন:' : '1. Select PDF Format:'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPdfFormatSelection('compact')}
                    className={`p-3 rounded-2xl border text-left transition-all flex flex-col gap-1 ${
                      pdfFormatSelection === 'compact'
                        ? 'bg-blue-50/80 border-blue-500 text-blue-900 dark:bg-blue-950/50 dark:border-blue-500 dark:text-blue-200 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-800/50 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    <span className="font-black text-xs">{lang === 'bn' ? 'সংক্ষিপ্ত ভিউ' : 'Compact Summary'}</span>
                    <span className="text-[10px] text-slate-400">{lang === 'bn' ? 'শুধুমাত্র মোট নম্বর' : 'Subject totals only'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPdfFormatSelection('breakdown')}
                    className={`p-3 rounded-2xl border text-left transition-all flex flex-col gap-1 ${
                      pdfFormatSelection === 'breakdown'
                        ? 'bg-purple-50/80 border-purple-500 text-purple-900 dark:bg-purple-950/50 dark:border-purple-500 dark:text-purple-200 shadow-sm'
                        : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-800/50 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    <span className="font-black text-xs">{lang === 'bn' ? 'টার্মভিত্তিক বিস্তৃত' : 'Term Breakdown'}</span>
                    <span className="text-[10px] text-slate-400">{lang === 'bn' ? 'পরীক্ষাভিত্তিক বিস্তারিত' : 'Term-wise detail'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Detailed vs Compact selector for Final Marksheet downloads */}
            {(downloadModalType === 'marksheet' || downloadModalType === 'single_marksheet') && (
              <div className="mb-5 space-y-2 text-left">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1">
                  {lang === 'bn' ? '১. মার্কশিটের ধরন নির্বাচন করুন:' : '1. Select Marksheet Format:'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMarksheetDetailMode('detailed')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      marksheetDetailMode === 'detailed'
                        ? 'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 ring-2 ring-indigo-500/20 shadow-sm'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="font-black text-xs leading-snug">
                      {lang === 'bn' ? 'বিস্তারিত মার্কশিট (সব পরীক্ষাসহ)' : 'Detailed (All Exams)'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-bold">
                      {lang === 'bn' ? 'প্রতি পরীক্ষার নম্বর, ওয়েটেজ ও অগ্রগতি' : 'Per-exam raw & weighted'}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMarksheetDetailMode('compact')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      marksheetDetailMode === 'compact'
                        ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20 shadow-sm'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="font-black text-xs leading-snug">
                      {lang === 'bn' ? 'সংক্ষিপ্ত মার্কশিট (শুধু মোট নম্বর)' : 'Compact (Totals Only)'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-bold">
                      {lang === 'bn' ? 'শুধু চূড়ান্ত মোট নম্বর ও GPA' : 'Final totals & GPA only'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMarksheetDetailMode('composite')}
                    className={`p-3 rounded-2xl border text-left transition-all sm:col-span-2 ${
                      marksheetDetailMode === 'composite'
                        ? 'border-emerald-600 bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 ring-2 ring-emerald-500/20 shadow-sm'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="font-black text-xs leading-snug flex items-center justify-between gap-2">
                      <span>{lang === 'bn' ? 'প্রোগ্রেস রিপোর্ট (ল্যান্ডস্কেপ A4)' : 'Progress Report (Landscape)'}</span>
                      <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300">
                        A4 Landscape
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-bold">
                      {lang === 'bn'
                        ? 'টার্মভিত্তিক সাব-কলাম, সর্বোচ্চ নম্বর, SBA চেকলিস্ট ও স্বাক্ষরসহ প্রিন্ট-রেডি কার্ড'
                        : 'Composite Term table, Max No, Grade Scale, SBA checklist & signatures (1 student/page)'}
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Page Layout selection if downloading mass marksheets (portrait formats only) */}
            {downloadModalType === 'marksheet' && marksheetDetailMode !== 'composite' && (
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
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block px-1">
                {downloadModalType === 'marksheet'
                  ? (lang === 'bn' ? '৩. ভাষা নির্বাচন করুন:' : '3. Select Language:')
                  : (lang === 'bn' ? '২. ভাষা নির্বাচন করুন:' : '2. Select Language:')}
              </label>
              
              <button 
                onClick={async () => {
                  setShowDownloadLangModal(false);
                  const includeBreakdown = marksheetDetailMode === 'detailed';
                  setTimeout(async () => {
                    if (downloadModalType === 'resultlist') {
                      await handleDownloadPDF('en', pdfFormatSelection === 'breakdown');
                    } else if (downloadModalType === 'marksheet') {
                      await handleMassDownloadMarksheets('en', marksheetLayoutMode, includeBreakdown);
                    } else if (downloadModalType === 'single_marksheet' && selectedStudentForDownload) {
                      await handleDownloadIndividualPDF(selectedStudentForDownload, 'en', includeBreakdown);
                    }
                  }, 50);
                }}
                className="w-full py-3.5 bg-[#2563EB] text-white font-black rounded-2xl shadow-lg shadow-blue-200 dark:shadow-none hover:scale-[1.01] active:scale-95 transition-all flex items-center justify-center gap-2 text-sm"
              >
                English
              </button>

              <button 
                onClick={async () => {
                  setShowDownloadLangModal(false);
                  const includeBreakdown = marksheetDetailMode === 'detailed';
                  setTimeout(async () => {
                    if (downloadModalType === 'resultlist') {
                      await handleDownloadPDF('bn', pdfFormatSelection === 'breakdown');
                    } else if (downloadModalType === 'marksheet') {
                      await handleMassDownloadMarksheets('bn', marksheetLayoutMode, includeBreakdown);
                    } else if (downloadModalType === 'single_marksheet' && selectedStudentForDownload) {
                      await handleDownloadIndividualPDF(selectedStudentForDownload, 'bn', includeBreakdown);
                    }
                  }, 50);
                }}
                className="w-full py-3.5 bg-emerald-600 text-white font-black rounded-2xl shadow-lg shadow-emerald-200 dark:shadow-none hover:scale-[1.01] active:scale-95 transition-all flex items-center justify-center gap-2 text-sm"
              >
                বাংলা (Bengali)
              </button>

              <button 
                onClick={() => setShowDownloadLangModal(false)}
                className="w-full py-2.5 text-slate-400 font-bold text-xs hover:text-slate-600 dark:hover:text-slate-200 transition-colors mt-1"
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
              <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>Create Final Result</h3>
              <button onClick={() => setShowCreate(false)} className={`w-9 h-9 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500' : 'bg-slate-50 text-slate-400'} rounded-xl flex items-center justify-center`}><X size={18} /></button>
            </div>
            
            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1 block">Title</label>
                <input type="text" className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-4 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20`} placeholder="e.g. Annual Result 2024" value={title} onChange={e => setTitle(e.target.value)} />
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 mb-1 block">Class</label>
                <select className={`w-full h-12 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 text-white' : 'bg-slate-50 text-[#1E293B]'} rounded-xl px-4 font-black text-sm outline-none border-2 border-transparent focus:border-[#2563EB]/20`} value={selectedClassId} onChange={e => setSelectedClassId(e.target.value)}>
                  <option value="">Select Class</option>
                  {classes.map(c => <option key={c.id} value={c.id}>{c.class_name}</option>)}
                </select>
              </div>

              {selectedClassId && (
                <div className="space-y-3">
                  {/* 2-Tab Source Toggle: Raw Exams vs Saved Term Final Results */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => {
                        if (createSourceTab !== 'exams') {
                          setCreateSourceTab('exams');
                          setSelectedExams([]);
                        }
                      }}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black transition-all ${
                        createSourceTab === 'exams'
                          ? 'bg-white dark:bg-slate-900 text-[#2563EB] dark:text-blue-400 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {lang === 'bn' ? 'সাধারণ পরীক্ষা (Exams)' : 'Exams'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (createSourceTab !== 'final_results') {
                          setCreateSourceTab('final_results');
                          setSelectedExams([]);
                        }
                      }}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black transition-all ${
                        createSourceTab === 'final_results'
                          ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {lang === 'bn' ? 'টার্ম ফাইনাল রেজাল্ট' : 'Combine Saved Terms'}
                    </button>
                  </div>

                  {createSourceTab === 'exams' ? (
                    <>
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 block">
                          {lang === 'bn' ? 'পরীক্ষা ও ওয়েটেজ (Weightage) সিলেক্ট করুন' : 'Select Exams & Weights'}
                        </label>
                      </div>

                      {/* Preset Shortcuts */}
                      <div className="p-3 bg-blue-50/70 dark:bg-slate-800/80 rounded-2xl border border-blue-100 dark:border-slate-700 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-black text-[#2563EB] dark:text-blue-400">
                          <Sparkles size={14} />
                          <span>{lang === 'bn' ? 'দ্রুত ওয়েটেজ সেটআপ (Quick Presets):' : 'Quick Weightage Presets:'}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => applyPreset('ct10_mt20_term70')}
                            className="col-span-2 py-2 px-2 bg-white dark:bg-slate-900 text-[#2563EB] dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-xl font-black text-xs hover:border-blue-500 active:scale-95 transition-all text-center"
                          >
                            CT 10% + MT 20% + Term 70%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyPreset('20_20_60')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-xs hover:border-blue-400 hover:text-blue-600 active:scale-95 transition-all text-center"
                          >
                            ২০% + ২০% + ৬০%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyPreset('25_25_50')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-xs hover:border-blue-400 hover:text-blue-600 active:scale-95 transition-all text-center"
                          >
                            ২৫% + ২৫% + ৫০%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyPreset('50_50')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-xs hover:border-blue-400 hover:text-blue-600 active:scale-95 transition-all text-center"
                          >
                            ৫০% + ৫০%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyPreset('equal')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-xs hover:border-blue-400 hover:text-blue-600 active:scale-95 transition-all text-center"
                          >
                            {lang === 'bn' ? 'সমান ভাগে' : 'Equal Shares'}
                          </button>
                        </div>
                      </div>

                      {availableExams.map(exam => {
                        const isSelected = selectedExams.some(e => e.examId === exam.id && e.sourceType !== 'final_result');
                        const weight = selectedExams.find(e => e.examId === exam.id && e.sourceType !== 'final_result')?.weight || 0;

                        return (
                          <div key={exam.id} className={`p-4 rounded-2xl border transition-all ${isSelected ? (madrasah?.theme === 'dark' ? 'bg-blue-500/10 border-blue-500/20' : 'bg-blue-50 border-blue-200') : (madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100')}`}>
                            <div className="flex items-center justify-between mb-2">
                              <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} text-sm`}>{exam.exam_name}</span>
                              <button 
                                type="button"
                                onClick={() => {
                                  if (isSelected) {
                                    setSelectedExams(selectedExams.filter(e => !(e.examId === exam.id && e.sourceType !== 'final_result')));
                                  } else {
                                    setSelectedExams([...selectedExams, { examId: exam.id, weight: 0, sourceType: 'exam', examName: exam.exam_name }]);
                                  }
                                }}
                                className={`w-6 h-6 rounded-lg flex items-center justify-center border ${isSelected ? 'bg-[#2563EB] border-[#2563EB] text-white' : (madrasah?.theme === 'dark' ? 'bg-slate-700 border-slate-600 text-transparent' : 'bg-white border-slate-200 text-transparent')}`}
                              >
                                <Check size={14} />
                              </button>
                            </div>
                            {isSelected && (
                              <div className="flex items-center gap-2">
                                <input 
                                  type="number" 
                                  className={`w-20 h-8 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-blue-200 text-[#1E293B]'} rounded-lg px-2 font-black text-xs outline-none border text-center`} 
                                  placeholder="0"
                                  value={weight || ''}
                                  onChange={e => {
                                    const val = parseFloat(e.target.value) || 0;
                                    setSelectedExams(selectedExams.map(ex => ex.examId === exam.id && ex.sourceType !== 'final_result' ? { ...ex, weight: val } : ex));
                                  }}
                                />
                                <span className="text-xs font-black text-blue-400">% Weight</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 block">
                          {lang === 'bn' ? 'সংরক্ষিত টার্ম ফাইনাল রেজাল্ট সিলেক্ট করুন' : 'Select Saved Term Finals'}
                        </label>
                      </div>

                      {/* Nested Grand Final Presets */}
                      <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-2xl border border-emerald-100 dark:border-emerald-900 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-black text-emerald-700 dark:text-emerald-400">
                          <Sparkles size={14} />
                          <span>{lang === 'bn' ? 'গ্র্যান্ড ফাইনাল প্রিসেট:' : 'Grand Final Presets:'}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => applyNestedTermPreset('25_25_50')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-xl font-black text-xs hover:border-emerald-500 active:scale-95 transition-all text-center"
                          >
                            25% + 25% + 50%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyNestedTermPreset('50_50')}
                            className="py-2 px-2 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-xl font-black text-xs hover:border-emerald-500 active:scale-95 transition-all text-center"
                          >
                            50% + 50%
                          </button>
                        </div>
                      </div>

                      {availableChildFinalResults.length === 0 ? (
                        <div className="p-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs font-bold text-slate-400">
                          {lang === 'bn'
                            ? 'এই শ্রেণির জন্য কোনো পূর্ববর্তী ফাইনাল রেজাল্ট পাওয়া যায়নি। আগে টার্ম ফাইনাল তৈরি করুন।'
                            : 'No saved Final Results found for this class yet. Create term finals first.'}
                        </div>
                      ) : (
                        availableChildFinalResults.map((fr) => {
                          const isSelected = selectedExams.some(
                            (e) => e.sourceType === 'final_result' && (e.finalResultId === fr.id || e.examId === fr.id)
                          );
                          const weight =
                            selectedExams.find(
                              (e) => e.sourceType === 'final_result' && (e.finalResultId === fr.id || e.examId === fr.id)
                            )?.weight || 0;

                          return (
                            <div
                              key={fr.id}
                              className={`p-4 rounded-2xl border transition-all ${
                                isSelected
                                  ? (madrasah?.theme === 'dark' ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-emerald-50 border-emerald-200')
                                  : (madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100')
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1.5">
                                <div>
                                  <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'} text-sm block`}>
                                    {fr.title}
                                  </span>
                                  <span className="text-[10px] font-bold text-slate-400">
                                    {fr.exams?.length || 0} {lang === 'bn' ? 'টি পরীক্ষা' : 'exams'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isSelected) {
                                      setSelectedExams(
                                        selectedExams.filter(
                                          (e) => !(e.sourceType === 'final_result' && (e.finalResultId === fr.id || e.examId === fr.id))
                                        )
                                      );
                                    } else {
                                      setSelectedExams([
                                        ...selectedExams,
                                        {
                                          examId: fr.id,
                                          finalResultId: fr.id,
                                          sourceType: 'final_result',
                                          examName: fr.title,
                                          weight: 0,
                                        },
                                      ]);
                                    }
                                  }}
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center border ${
                                    isSelected
                                      ? 'bg-emerald-600 border-emerald-600 text-white'
                                      : (madrasah?.theme === 'dark' ? 'bg-slate-700 border-slate-600 text-transparent' : 'bg-white border-slate-200 text-transparent')
                                  }`}
                                >
                                  <Check size={14} />
                                </button>
                              </div>
                              {isSelected && (
                                <div className="flex items-center gap-2 mt-2">
                                  <input
                                    type="number"
                                    className={`w-20 h-8 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-emerald-200 text-[#1E293B]'} rounded-lg px-2 font-black text-xs outline-none border text-center`}
                                    placeholder="0"
                                    value={weight || ''}
                                    onChange={(e) => {
                                      const val = parseFloat(e.target.value) || 0;
                                      setSelectedExams(
                                        selectedExams.map((ex) =>
                                          ex.sourceType === 'final_result' && (ex.finalResultId === fr.id || ex.examId === fr.id)
                                            ? { ...ex, weight: val }
                                            : ex
                                        )
                                      );
                                    }}
                                  />
                                  <span className="text-xs font-black text-emerald-500">% Weight</span>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </>
                  )}
                  
                  <div className="flex items-center justify-between px-2 pt-2">
                    <span className="text-xs font-black text-slate-400">Total Weight:</span>
                    <span className={`text-sm font-black ${selectedExams.reduce((sum, e) => sum + e.weight, 0) > 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                      {selectedExams.reduce((sum, e) => sum + e.weight, 0)}%
                    </span>
                  </div>
                </div>
              )}

              <button onClick={handleSave} className="w-full py-4 bg-[#2563EB] text-white font-black rounded-2xl shadow-premium flex items-center justify-center gap-2 active:scale-95 transition-all">
                <Save size={20} /> Save Result Config
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FinalResults;
