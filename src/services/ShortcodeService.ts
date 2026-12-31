
import { supabase } from 'lib/supabase';
import { extractStudentExtraFields } from 'utils/studentExtraFields';
import { getTodayMonthString } from 'utils/calendarUtils';
import { isStructureApplicableForMonth } from 'utils/feeCategoryHelper';
import { fetchAllPaginated } from 'utils/paginatedQuery';
import {
  resolvePassMark,
  hasHighSchoolComponentFailure,
  getCombinedComponentFailureDetails,
  getOptionalBonusMarks,
  getSubjectGradeAndPoint,
  getBefaqGradeAndGpa,
} from 'utils/resultCalculations';

const isMissingColErr = (err: any): boolean => {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the .* column/i.test(msg)
  );
};

const parseNullableNum = (val: unknown): number | null => {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
};

const parseRollNum = (rawRoll: unknown): number => {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  const normalized = String(rawRoll ?? '').trim().replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
  const n = parseInt(normalized, 10);
  return Number.isNaN(n) ? 0 : n;
};

const formatMonthName = (monthVal: any, isEnglish: boolean = false): string => {
  if (!monthVal) return '-';
  const str = String(monthVal).trim();
  if (!str || str === '-') return '-';

  const bnMonths = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
  const enMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const targetMonths = isEnglish ? enMonths : bnMonths;

  // Match YYYY-MM (e.g. 2026-07)
  const match = str.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    const monthNum = parseInt(match[2], 10);
    if (monthNum >= 1 && monthNum <= 12) {
      return targetMonths[monthNum - 1];
    }
  }

  // Match DD-MM-YYYY
  const matchDmy = str.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (matchDmy) {
    const monthNum = parseInt(matchDmy[2], 10);
    if (monthNum >= 1 && monthNum <= 12) {
      return targetMonths[monthNum - 1];
    }
  }

  // Numeric month 1-12
  const num = parseInt(str, 10);
  if (!isNaN(num) && num >= 1 && num <= 12 && str.length <= 2) {
    return targetMonths[num - 1];
  }

  return str;
};

export const ShortcodeService = {
  /**
   * Replaces shortcodes in a message with student-specific data.
   */
  getPreviewMessage: (message: string, madrasahName: string, previewLang?: 'bn' | 'en'): string => {
    if (!message) return '';
    const useEnglishDummy =
      previewLang === 'en' ||
      (previewLang === undefined && !/[^\x00-\x7F]/.test(message));

    if (useEnglishDummy) {
      const dummyEn = {
        student_name: 'Abdullah',
        teacher_name: 'Abdur Rahman',
        father_name: 'Abdul Karim',
        guardian_name: 'Abdul Karim',
        class_name: 'Class 5',
        roll: '12',
        due_amount: 500,
        paid_amount: 500,
        result_grade: 'A+',
        result_gpa: '5.00',
        merit_position: '1st',
        exam_name: 'Midterm',
        exam_subject: 'English',
        total_marks: 500,
        obtained_marks: 450,
        attendance_percentage: 95,
        month: 'January',
        institution_name: madrasahName || 'Institution',
      };
      return ShortcodeService.replaceShortcodes(message, dummyEn);
    }

    const dummyData = {
      student_name: 'আব্দুল্লাহ',
      teacher_name: 'আব্দুর রহমান',
      father_name: 'আব্দুল করিম',
      guardian_name: 'আব্দুল করিম',
      class_name: '৫ম শ্রেণি',
      roll: '১২',
      due_amount: 500,
      paid_amount: 500,
      result_grade: 'A+',
      result_gpa: '5.00',
      merit_position: '১ম',
      exam_name: '১ম সাময়িক',
      exam_subject: 'বাংলা',
      total_marks: 500,
      obtained_marks: 450,
      attendance_percentage: 95,
      month: 'জানুয়ারি',
      institution_name: madrasahName || 'প্রতিষ্ঠান',
    };
    return ShortcodeService.replaceShortcodes(message, dummyData);
  },

  replaceShortcodes: (message: string, data: any): string => {
    if (!message) return '';

    console.log('Replacing shortcodes in message:', message);
    console.log('Data for replacement:', data);

    const extraFields = extractStudentExtraFields(data);
    const resolvedFatherName = (extraFields.father_name || data.father_name || '').trim() || '-';
    const resolvedGuardianName = (data.guardian_name || '').trim() || '-';
    const isEnglishMsg = !/[^\x00-\x7F]/.test(message);
    const resolvedInstName = data.institution_name || data.institute_name || '-';
    const resolvedAmount =
      data.amount !== undefined
        ? data.amount
        : (data.paid_amount !== undefined
            ? data.paid_amount
            : (data.due_amount !== undefined ? data.due_amount : '-'));

    const shortcodes: Record<string, any> = {
      '{student_name}': data.student_name || '-',
      '{teacher_name}': data.teacher_name || data.name || data.student_name || '-',
      '{father_name}': resolvedFatherName,
      '{guardian_name}': resolvedGuardianName,
      '{class}': data.class_name || '-',
      '{roll}': data.roll || '-',
      '{due_amount}': data.due_amount !== undefined ? data.due_amount : '-',
      '{paid_amount}': data.paid_amount !== undefined ? data.paid_amount : '-',
      '{amount}': resolvedAmount,
      '{result_grade}': data.result_grade || '-',
      '{gpa}': data.result_gpa || '-',
      '{merit_position}': data.merit_position || '-',
      '{exam_name}': data.exam_name || '-',
      '{exam_subject}': data.exam_subject || '-',
      '{total_marks}': data.total_marks !== undefined ? data.total_marks : (data.total_mark !== undefined ? data.total_mark : '-'),
      '{total_mark}': data.total_marks !== undefined ? data.total_marks : (data.total_mark !== undefined ? data.total_mark : '-'),
      '{exam_total_marks}': data.total_marks !== undefined ? data.total_marks : (data.total_mark !== undefined ? data.total_mark : '-'),
      '{obtained_marks}': data.obtained_marks !== undefined ? data.obtained_marks : (data.obtained_mark !== undefined ? data.obtained_mark : '-'),
      '{obtained_mark}': data.obtained_marks !== undefined ? data.obtained_marks : (data.obtained_mark !== undefined ? data.obtained_mark : '-'),
      '{attendance_percentage}': data.attendance_percentage !== undefined ? `${data.attendance_percentage}%` : '-',
      '{institution_name}': resolvedInstName,
      '{institute_name}': resolvedInstName,
      '{month}': data.month ? formatMonthName(data.month, isEnglishMsg) : '-',
      '{date}': new Date().toLocaleDateString(isEnglishMsg ? 'en-GB' : 'bn-BD'),
    };

    let finalMessage = message;
    Object.entries(shortcodes).forEach(([code, value]) => {
      const regex = new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      finalMessage = finalMessage.replace(regex, String(value));
    });

    console.log('Final message after replacement:', finalMessage);
    return finalMessage;
  },

  /**
   * Fetches all necessary data for shortcode replacement for a list of students.
   */
  fetchShortcodeData: async (
    institutionId: string,
    studentIds: string[],
    options?: {
      academicYear?: { id?: string; start_date?: string; end_date?: string; year_name?: string; status?: string } | null;
      examId?: string;
      classIdByStudentId?: Record<string, string>;
    }
  ) => {
    if (studentIds.length === 0) return [];

    const currentMonth = getTodayMonthString(); // YYYY-MM
    const currentCalendarYear = currentMonth.slice(0, 4);

    // 1. Fetch Students, Institution Info, Academic Years, and Accounting Data
    const [studentsRes, instRes, academicYearsRes, allFeesRes, structuresRes, settingsRes] = await Promise.all([
      supabase
        .from('students')
        .select(`
          *,
          classes (class_name),
          institutions (name)
        `)
        .in('id', studentIds),
      supabase.from('institutions').select('config_json, name').eq('id', institutionId).maybeSingle(),
      supabase
        .from('academic_years')
        .select('id, start_date, end_date, status')
        .eq('institution_id', institutionId)
        .order('start_date', { ascending: false }),
      supabase.from('fees').select('*').in('student_id', studentIds),
      supabase.from('fee_structures').select('*').eq('institution_id', institutionId),
      supabase.from('student_fee_settings').select('*').in('student_id', studentIds)
    ]);

    const { data: students, error: studentError } = studentsRes;
    if (studentError || !students) {
      console.error('Error fetching student data for shortcodes:', studentError);
      return [];
    }

    const inst = instRes.data;
    let instConfig: any = inst?.config_json || {};
    if (typeof instConfig === 'string') {
      try {
        instConfig = JSON.parse(instConfig);
      } catch {
        instConfig = {};
      }
    }

    const academicYears = academicYearsRes.data || [];
    const activeYear =
      academicYears.find((y: any) => y.status === 'active') ||
      (instConfig?.active_academic_year_id
        ? academicYears.find((y: any) => y.id === instConfig.active_academic_year_id)
        : null) ||
      {
        id: null,
        start_date: `${currentCalendarYear}-01-01`,
        end_date: `${currentCalendarYear}-12-31`,
      };

    const activeYearId: string | null = activeYear.id || null;
    const yearStartMonth: string = (activeYear.start_date || `${currentCalendarYear}-01-01`).slice(0, 7);
    const yearEndMonth: string = (activeYear.end_date || `${currentCalendarYear}-12-31`).slice(0, 7);
    const endCapMonth: string = currentMonth <= yearEndMonth ? currentMonth : yearEndMonth;

    const monthsToDate: string[] = [];
    if (/^\d{4}-\d{2}$/.test(yearStartMonth) && /^\d{4}-\d{2}$/.test(endCapMonth) && yearStartMonth <= endCapMonth) {
      let [y, m] = yearStartMonth.split('-').map(Number);
      const [endY, endM] = endCapMonth.split('-').map(Number);
      while (y < endY || (y === endY && m <= endM)) {
        monthsToDate.push(`${y}-${String(m).padStart(2, '0')}`);
        m++;
        if (m > 12) {
          m = 1;
          y++;
        }
      }
    }

    const allFees = allFeesRes.data || [];
    const structures = (structuresRes.data || []).filter(
      (fs: any) => !activeYearId || !fs.academic_year_id || fs.academic_year_id === activeYearId
    );
    const settings = settingsRes.data || [];

    const activeFees = allFees.filter((f: any) => {
      if (activeYearId) {
        if (f.academic_year_id) return f.academic_year_id === activeYearId;
        return Boolean(f.month && f.month >= yearStartMonth && f.month <= yearEndMonth);
      }
      return Boolean(f.month && f.month >= yearStartMonth && f.month <= yearEndMonth);
    });

    const studentBalances: Record<string, { due: number, paid: number }> = {};

    students.forEach(s => {
      const studentSettings = settings.filter((set: any) => set.student_id === s.id);
      const studentStructures = structures.filter((fs: any) => fs.class_id === s.class_id || fs.class_id === null);

      let totalPayableToDate = 0;
      for (const monthStr of monthsToDate) {
        const [my, mm] = monthStr.split('-').map(Number);
        const monthStart = `${monthStr}-01`;
        const lastDay = new Date(my, mm, 0).getDate();
        const monthEnd = `${monthStr}-${String(lastDay).padStart(2, '0')}`;

        for (const fs of studentStructures) {
          const setting = studentSettings.find((ss: any) => ss.fee_structure_id === fs.id);
          const isEnabled = setting ? setting.is_enabled !== false : true;
          if (!isEnabled) continue;
          if (fs.start_date && fs.start_date > monthEnd) continue;
          if (fs.due_date && fs.due_date < monthStart) continue;
          if (!isStructureApplicableForMonth(fs, monthStr, { config_json: instConfig })) continue;

          const amountToCharge = (setting?.custom_amount !== undefined && setting?.custom_amount !== null)
            ? Number(setting.custom_amount)
            : Number(fs.amount || 0);

          totalPayableToDate += amountToCharge;
        }
      }

      const studentActiveFees = activeFees.filter((f: any) => f.student_id === s.id);
      const totalPaidInActiveYear = studentActiveFees.reduce(
        (sum: number, f: any) => sum + Number(f.amount_paid || 0) + Number(f.discount || 0),
        0
      );
      const totalOutstanding = Math.max(0, totalPayableToDate - totalPaidInActiveYear);

      const currentMonthFees = studentActiveFees.filter((f: any) => f.month === currentMonth);
      let paidAmount = 0;
      if (currentMonthFees.length > 0) {
        paidAmount = currentMonthFees.reduce((sum: number, f: any) => sum + Number(f.amount_paid || 0), 0);
      } else if (studentActiveFees.length > 0) {
        const sortedFees = [...studentActiveFees].sort((a: any, b: any) => {
          const tA = a.created_at || a.payment_date || a.month || '';
          const tB = b.created_at || b.payment_date || b.month || '';
          return String(tB).localeCompare(String(tA));
        });
        paidAmount = Number(sortedFees[0]?.amount_paid || 0);
      }

      studentBalances[s.id] = {
        due: totalOutstanding,
        paid: paidAmount
      };
    });

    // 3. Fetch Latest Exam Results specific to each class (100% synced with SchoolResultEngine & BefaqResultEngine)
    const defaultResultEngine = instConfig?.result_engine || 'school';
    const meritMode = instConfig?.merit_ranking_mode || 'total_marks_first';
    const optTotalMode: 'include' | 'exclude' | 'bonus_above_40' =
      instConfig?.optional_subject_total_mode === 'exclude' ||
      instConfig?.optional_subject_total_mode === 'bonus_above_40'
        ? instConfig.optional_subject_total_mode
        : 'include';

    const getStudentClassId = (s: any): string =>
      options?.classIdByStudentId?.[String(s.id)] || String(s.class_id || '');
    const optYear = options?.academicYear || null;
    const hasYearDateRange = Boolean(optYear?.start_date && optYear?.end_date);
    const hasYearFilter = Boolean(optYear?.id || hasYearDateRange);

    const sortExamRows = (rows: any[]) =>
      [...rows].sort((a, b) => {
        const pubDiff = (b?.is_published ? 1 : 0) - (a?.is_published ? 1 : 0);
        if (pubDiff !== 0) return pubDiff;
        const dateDiff = String(b?.exam_date || '').localeCompare(String(a?.exam_date || ''));
        if (dateDiff !== 0) return dateDiff;
        return String(b?.created_at || '').localeCompare(String(a?.created_at || ''));
      });

    const matchesAcademicYearFilter = (exam: any, dateField: 'exam_date' | 'created_at'): boolean => {
      if (!hasYearFilter) return true;
      if (optYear?.id && exam?.academic_year_id && String(exam.academic_year_id) === String(optYear.id)) {
        return true;
      }
      if (hasYearDateRange) {
        const rawDate = String(exam?.[dateField] || '').slice(0, 10);
        if (rawDate) {
          return rawDate >= String(optYear!.start_date).slice(0, 10) && rawDate <= String(optYear!.end_date).slice(0, 10);
        }
      }
      // If exam explicitly belongs to a different academic year, exclude it
      if (optYear?.id && exam?.academic_year_id && String(exam.academic_year_id) !== String(optYear.id)) {
        return false;
      }
      return true;
    };

    const classIds: string[] = [...new Set<string>(students.map((s: any) => getStudentClassId(s)).filter(Boolean))];
    const examsMap: Record<string, string> = {}; // student_id -> latest exam name
    const meritPositions: Record<string, number> = {}; // student_id -> rank
    const computedExamSummary: Record<
      string,
      {
        total_marks: number;
        obtained_marks: number;
        grade: string;
        gpa: string;
        subjectsStr: string;
      }
    > = {};

    for (const cid of classIds) {
      const classStudentsInReq = students.filter((s: any) => getStudentClassId(s) === cid);
      const classStudentIds = classStudentsInReq.map((s: any) => String(s.id));
      const classEngineToken = instConfig?.class_result_engines?.[cid];
      const effectiveClassEngine =
        classEngineToken === 'befaq'
          ? 'befaq'
          : (classEngineToken === 'school' || classEngineToken === 'gpa' || classEngineToken === 'high_school' || classEngineToken === 'grading' || classEngineToken === 'grading_optional')
            ? 'school'
            : (defaultResultEngine === 'befaq' ? 'befaq' : 'school');

      // Fetch roll map for deterministic tie-breaking matching Result Sheet
      const { data: classStudentsRows } = await fetchAllPaginated(() =>
        supabase.from('students').select('id, roll').eq('class_id', cid)
      );
      const rollByStudentId = new Map<string, number>();
      (classStudentsRows || []).forEach((st: any) => {
        rollByStudentId.set(String(st.id), parseRollNum(st.roll));
      });
      classStudentsInReq.forEach((s: any) => {
        if (!rollByStudentId.has(String(s.id))) {
          rollByStudentId.set(String(s.id), parseRollNum(s.roll));
        }
      });

      if (effectiveClassEngine === 'school') {
        let latestExam: any = null;
        if (options?.examId) {
          const { data: exactExam } = await supabase
            .from('exams')
            .select('id, exam_name, exam_date, academic_year_id, class_id, is_published, created_at')
            .eq('id', options.examId)
            .maybeSingle();
          latestExam = exactExam || null;
        } else {
          let candRes: any = await supabase
            .from('exams')
            .select('id, exam_name, exam_date, academic_year_id, class_id, is_published, created_at')
            .eq('class_id', cid)
            .order('exam_date', { ascending: false })
            .limit(15);
          if (candRes.error && isMissingColErr(candRes.error)) {
            candRes = await supabase
              .from('exams')
              .select('id, exam_name, exam_date, class_id, created_at')
              .eq('class_id', cid)
              .order('exam_date', { ascending: false })
              .limit(15);
          }

          let candidates: any[] = sortExamRows(
            (candRes.data || []).filter((ex: any) => matchesAcademicYearFilter(ex, 'exam_date'))
          );

          if (candidates.length > 0 && classStudentIds.length > 0) {
            const candidateIds = candidates.map((e: any) => e.id);
            const { data: existingMarkRows } = await supabase
              .from('exam_marks')
              .select('exam_id')
              .in('exam_id', candidateIds)
              .in('student_id', classStudentIds)
              .limit(500);
            const markedExamIds = new Set<string>(
              (existingMarkRows || []).map((r: any) => String(r.exam_id))
            );
            latestExam = candidates.find((e: any) => markedExamIds.has(String(e.id))) || null;
          }

          // Promoted-student fallback: when not locked to an archived year and no marked exam exists under current class_id
          if (!latestExam && optYear?.status !== 'archived' && classStudentIds.length > 0) {
            const { data: studentMarkExamRows } = await supabase
              .from('exam_marks')
              .select('exam_id')
              .in('student_id', classStudentIds)
              .limit(500);
            const fallbackExamIds = [
              ...new Set<string>((studentMarkExamRows || []).map((r: any) => String(r.exam_id)).filter(Boolean)),
            ];
            if (fallbackExamIds.length > 0) {
              let fbRes: any = await supabase
                .from('exams')
                .select('id, exam_name, exam_date, academic_year_id, class_id, is_published, created_at')
                .in('id', fallbackExamIds);
              if (fbRes.error && isMissingColErr(fbRes.error)) {
                fbRes = await supabase
                  .from('exams')
                  .select('id, exam_name, exam_date, class_id, created_at')
                  .in('id', fallbackExamIds);
              }
              const fbSorted = sortExamRows(fbRes.data || []);
              latestExam = fbSorted[0] || null;
            }
          }
        }

        if (latestExam) {
          // If fallback resolved an exam from a previous class, supplement roll map for tie-breaking
          if (latestExam.class_id && String(latestExam.class_id) !== cid) {
            const { data: origClassStudents } = await fetchAllPaginated(() =>
              supabase.from('students').select('id, roll').eq('class_id', latestExam.class_id)
            );
            (origClassStudents || []).forEach((st: any) => {
              if (!rollByStudentId.has(String(st.id))) {
                rollByStudentId.set(String(st.id), parseRollNum(st.roll));
              }
            });
          }
          // Fetch full subjects (with safe fallback for older schemas)
          let subsRes: any = await supabase
            .from('exam_subjects')
            .select('id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id, sort_order')
            .eq('exam_id', latestExam.id)
            .order('sort_order', { ascending: true });
          if (subsRes.error && isMissingColErr(subsRes.error)) {
            subsRes = await supabase
              .from('exam_subjects')
              .select('id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, is_optional, pair_with_id, sort_order')
              .eq('exam_id', latestExam.id)
              .order('sort_order', { ascending: true });
          }
          if (subsRes.error && isMissingColErr(subsRes.error)) {
            subsRes = await supabase
              .from('exam_subjects')
              .select('id, subject_name, full_marks, pass_marks, is_optional, pair_with_id')
              .eq('exam_id', latestExam.id);
          }
          const subs: any[] = Array.isArray(subsRes.data) ? subsRes.data : [];

          // Paginate ALL marks rows for this exam (avoids Supabase 1,000-row truncation!)
          let marksRes: any = await fetchAllPaginated(() =>
            supabase
              .from('exam_marks')
              .select('id, student_id, exam_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks, ct_marks')
              .eq('exam_id', latestExam.id)
          );
          if (marksRes.error && isMissingColErr(marksRes.error)) {
            marksRes = await fetchAllPaginated(() =>
              supabase
                .from('exam_marks')
                .select('id, student_id, exam_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks')
                .eq('exam_id', latestExam.id)
            );
          }
          if (marksRes.error && isMissingColErr(marksRes.error)) {
            marksRes = await fetchAllPaginated(() =>
              supabase
                .from('exam_marks')
                .select('id, student_id, exam_id, subject_id, marks_obtained')
                .eq('exam_id', latestExam.id)
            );
          }
          const allMarksData: any[] = Array.isArray(marksRes.data) ? marksRes.data : [];

          // Index marks by student_id -> subject_id
          const marksByStudent = new Map<string, Map<string, any>>();
          allMarksData.forEach((m: any) => {
            if (!m?.student_id || !m?.subject_id) return;
            const sid = String(m.student_id);
            if (!marksByStudent.has(sid)) marksByStudent.set(sid, new Map());
            marksByStudent.get(sid)!.set(String(m.subject_id), m);
          });

          const localResultSystem =
            classEngineToken === 'befaq'
              ? 'befaq'
              : (instConfig?.class_result_systems?.[cid] || instConfig?.result_system || 'grading');
          const isBefaqLocal = localResultSystem === 'befaq';
          const isHighSchool = localResultSystem === 'high_school';
          const manualAttMap = instConfig?.exam_manual_attendance?.[latestExam.id] || {};
          const subById = new Map<string, any>(subs.map((sub: any) => [String(sub.id), sub]));

          const evaluatedList: Array<{
            id: string;
            total_marks: number;
            total_full: number;
            pass_status: boolean;
            gpa: string;
            grade: string;
            attendance: number;
            roll: number;
            has_any_mark: boolean;
            subjectsStr: string;
          }> = [];

          marksByStudent.forEach((stdMarkMap, sid) => {
            let totalMarks = 0;
            let totalPossible = 0;
            let passStatus = true;
            let pointsSum = 0;
            let numMainSubjects = 0;
            const processedIds = new Set<string>();
            const hasAnyMark = stdMarkMap.size > 0;

            const isOptionalForStudent = (subId: string, fallbackOpt?: boolean): boolean => {
              if (localResultSystem === 'high_school') {
                const overrideId =
                  instConfig?.exam_student_optional_subjects?.[latestExam.id]?.[sid] ||
                  instConfig?.class_student_optional_subjects?.[cid]?.[sid];
                if (overrideId !== undefined) return String(overrideId) === String(subId);
              }
              return Boolean(fallbackOpt);
            };

            subs.forEach((sub: any) => {
              const subId = String(sub.id);
              if (processedIds.has(subId)) return;
              const isChild = !isBefaqLocal && Boolean(sub.pair_with_id) && subById.has(String(sub.pair_with_id));
              if (isChild) return;

              const children = !isBefaqLocal
                ? subs.filter((c: any) => c.pair_with_id && String(c.pair_with_id) === subId)
                : [];

              if (children.length > 0) {
                const pairedSubjects = [sub, ...children];
                const isPairOptional =
                  isOptionalForStudent(subId, sub.is_optional) ||
                  children.some((c: any) => isOptionalForStudent(String(c.id), c.is_optional));
                const isOptionalEffectively =
                  isPairOptional && (localResultSystem === 'grading_optional' || isHighSchool);

                let combinedObtained = 0;
                let combinedFull = 0;
                const pairedMarks: Array<{ cq: any; mcq: any; practical: any; ct: any }> = [];

                pairedSubjects.forEach((pSub: any) => {
                  const pMark = stdMarkMap.get(String(pSub.id));
                  combinedObtained += Number(pMark?.marks_obtained || 0);
                  combinedFull += Number(pSub.full_marks || 100);
                  pairedMarks.push({
                    cq: parseNullableNum(pMark?.cq_marks),
                    mcq: parseNullableNum(pMark?.mcq_marks),
                    practical: parseNullableNum(pMark?.practical_marks),
                    ct: parseNullableNum(pMark?.ct_marks),
                  });
                  processedIds.add(String(pSub.id));
                });

                let combinedFailed = false;
                if (isHighSchool && getCombinedComponentFailureDetails(pairedSubjects, pairedMarks).anyFailed) {
                  combinedFailed = true;
                }
                const combinedPassMark = pairedSubjects.reduce(
                  (sum: number, pSub: any) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
                  0
                );
                if (combinedObtained < combinedPassMark) combinedFailed = true;

                const pct = combinedFull > 0 ? (combinedObtained / combinedFull) * 100 : 0;
                const { gpa: gpStr } = getSubjectGradeAndPoint(pct, !combinedFailed);
                const gp = parseFloat(gpStr) || 0;

                if (!isBefaqLocal && !isOptionalEffectively && combinedFailed) passStatus = false;

                if (!isOptionalEffectively || optTotalMode === 'include') {
                  totalMarks += combinedObtained;
                  totalPossible += combinedFull;
                } else if (optTotalMode === 'bonus_above_40') {
                  totalMarks += getOptionalBonusMarks(combinedObtained, combinedFull);
                }

                if (localResultSystem === 'grading_optional' || isHighSchool) {
                  if (!isPairOptional) {
                    pointsSum += gp;
                    numMainSubjects++;
                  } else if (gp > 2) {
                    pointsSum += gp - 2;
                  }
                } else {
                  pointsSum += gp;
                  numMainSubjects++;
                }
              } else {
                const mk = stdMarkMap.get(subId);
                const score = Number(mk?.marks_obtained || 0);
                const full = Number(sub.full_marks || 100);
                const pass = resolvePassMark(sub.pass_marks, full);
                let failed = score < pass;

                if (
                  isHighSchool &&
                  hasHighSchoolComponentFailure(sub, {
                    cq: parseNullableNum(mk?.cq_marks),
                    mcq: parseNullableNum(mk?.mcq_marks),
                    practical: parseNullableNum(mk?.practical_marks),
                    ct: parseNullableNum(mk?.ct_marks),
                  })
                ) {
                  failed = true;
                }

                const isSubOpt = isOptionalForStudent(subId, sub.is_optional);
                const isOptionalEffectively =
                  isSubOpt && (localResultSystem === 'grading_optional' || isHighSchool);

                if (!isBefaqLocal && !isOptionalEffectively && failed) passStatus = false;

                const pct = full > 0 ? (score / full) * 100 : 0;
                const { gpa: gpStr } = getSubjectGradeAndPoint(pct, !failed);
                const gp = parseFloat(gpStr) || 0;

                if (!isOptionalEffectively || optTotalMode === 'include') {
                  totalMarks += score;
                  totalPossible += full;
                } else if (optTotalMode === 'bonus_above_40') {
                  totalMarks += getOptionalBonusMarks(score, full);
                }

                if (localResultSystem === 'grading_optional' || isHighSchool) {
                  if (!isSubOpt) {
                    pointsSum += gp;
                    numMainSubjects++;
                  } else if (gp > 2) {
                    pointsSum += gp - 2;
                  }
                } else {
                  pointsSum += gp;
                  numMainSubjects++;
                }
                processedIds.add(subId);
              }
            });

            if (subs.length === 0) passStatus = totalMarks > 0;

            let finalGpa = '0.00';
            let grade = '-';
            const avgPct = totalPossible > 0 ? (totalMarks / totalPossible) * 100 : 0;

            if (isBefaqLocal) {
              const befaqRes = getBefaqGradeAndGpa(avgPct);
              passStatus = !befaqRes.failed;
              finalGpa = befaqRes.gpa;
              grade = befaqRes.grade;
            } else if (localResultSystem === 'division') {
              if (avgPct >= 80) grade = 'মুমতায';
              else if (avgPct >= 65) grade = 'জা. জিদ্দান';
              else if (avgPct >= 50) grade = 'জায়্যিদ';
              else if (avgPct >= 35) grade = 'মাকবুল';
              else grade = 'রাসিব';
              passStatus = grade !== 'রাসিব';
              finalGpa = `${Math.round(avgPct * 10) / 10}%`;
            } else if (localResultSystem === 'hifz' || localResultSystem === 'marks') {
              if (!passStatus) {
                grade = 'F';
                finalGpa = '0.00';
              } else {
                const g = getSubjectGradeAndPoint(avgPct, avgPct >= 33);
                grade = g.grade;
                finalGpa = g.gpa;
              }
            } else if (numMainSubjects > 0) {
              if (!passStatus) {
                grade = 'F';
                finalGpa = '0.00';
              } else {
                const avgGp = Math.min(5.0, pointsSum / numMainSubjects);
                finalGpa = avgGp.toFixed(2);
                if (avgGp >= 5.0) grade = 'A+';
                else if (avgGp >= 4.0) grade = 'A';
                else if (avgGp >= 3.5) grade = 'A-';
                else if (avgGp >= 3.0) grade = 'B';
                else if (avgGp >= 2.0) grade = 'C';
                else if (avgGp >= 1.0) grade = 'D';
                else grade = 'F';
              }
            }

            const rawAtt = manualAttMap[sid] ?? '';
            const attVal = parseFloat(String(rawAtt).replace(/[^0-9.]/g, '')) || 0;

            const subjectsStr = subs
              .filter((sub: any) => stdMarkMap.has(String(sub.id)))
              .map((sub: any) => `${sub.subject_name}: ${stdMarkMap.get(String(sub.id)).marks_obtained}`)
              .join(', ');

            evaluatedList.push({
              id: sid,
              total_marks: Math.round(totalMarks * 100) / 100,
              total_full: Math.round(totalPossible * 100) / 100,
              pass_status: passStatus,
              gpa: finalGpa,
              grade,
              attendance: attVal,
              roll: rollByStudentId.get(sid) || 0,
              has_any_mark: hasAnyMark,
              subjectsStr,
            });
          });

          evaluatedList.sort((a, b) => {
            if (a.has_any_mark && !b.has_any_mark) return -1;
            if (!a.has_any_mark && b.has_any_mark) return 1;
            if (a.pass_status && !b.pass_status) return -1;
            if (!a.pass_status && b.pass_status) return 1;

            if (meritMode === 'gpa_first') {
              const gpaDiff = (parseFloat(b.gpa) || 0) - (parseFloat(a.gpa) || 0);
              if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
              const marksDiff = b.total_marks - a.total_marks;
              if (Math.abs(marksDiff) > 0.001) return marksDiff;
              const attDiff = b.attendance - a.attendance;
              if (Math.abs(attDiff) > 0.001) return attDiff;
              return a.roll - b.roll;
            } else if (meritMode === 'total_marks_first') {
              const marksDiff = b.total_marks - a.total_marks;
              if (Math.abs(marksDiff) > 0.001) return marksDiff;
              const gpaDiff = (parseFloat(b.gpa) || 0) - (parseFloat(a.gpa) || 0);
              if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
              const attDiff = b.attendance - a.attendance;
              if (Math.abs(attDiff) > 0.001) return attDiff;
              return a.roll - b.roll;
            } else {
              const marksDiff = b.total_marks - a.total_marks;
              if (Math.abs(marksDiff) > 0.001) return marksDiff;
              return a.roll - b.roll;
            }
          });

          let currentRank = 1;
          let rankedValidCount = 0;
          evaluatedList.forEach((item) => {
            if (!item.has_any_mark) return;
            if (rankedValidCount > 0) {
              const prev = evaluatedList[rankedValidCount - 1];
              let isTie = false;
              if (meritMode === 'gpa_first' || meritMode === 'total_marks_first') {
                isTie =
                  prev.pass_status === item.pass_status &&
                  Math.abs((parseFloat(prev.gpa) || 0) - (parseFloat(item.gpa) || 0)) < 0.001 &&
                  Math.abs(prev.total_marks - item.total_marks) < 0.001 &&
                  Math.abs(prev.attendance - item.attendance) < 0.001;
              } else {
                isTie =
                  prev.pass_status === item.pass_status &&
                  Math.abs(prev.total_marks - item.total_marks) < 0.001;
              }
              if (!isTie) currentRank++;
            }
            rankedValidCount++;
            meritPositions[item.id] = currentRank;
            computedExamSummary[item.id] = {
              total_marks: item.total_full,
              obtained_marks: item.total_marks,
              grade: item.grade,
              gpa: item.gpa,
              subjectsStr: item.subjectsStr,
            };
          });

          classStudentsInReq.forEach(s => { examsMap[s.id] = latestExam.exam_name; });
        }
      } else {
        // Befaq / Qawmi engine (matches BefaqResultEngine.tsx division-based pass/fail + pagination)
        let latestExam: any = null;
        if (options?.examId) {
          const { data: exactExam } = await supabase
            .from('befaq_exams')
            .select('id, exam_name, marhala_id, created_at')
            .eq('id', options.examId)
            .maybeSingle();
          latestExam = exactExam || null;
        } else {
          let candRes: any = await supabase
            .from('befaq_exams')
            .select('id, exam_name, marhala_id, is_published, academic_year_id, created_at')
            .eq('marhala_id', cid)
            .order('created_at', { ascending: false })
            .limit(15);
          if (candRes.error && isMissingColErr(candRes.error)) {
            candRes = await supabase
              .from('befaq_exams')
              .select('id, exam_name, marhala_id, created_at')
              .eq('marhala_id', cid)
              .order('created_at', { ascending: false })
              .limit(15);
          }

          const candidates: any[] = sortExamRows(
            (candRes.data || []).filter((ex: any) => matchesAcademicYearFilter(ex, 'created_at'))
          );

          if (candidates.length > 0 && classStudentIds.length > 0) {
            const candidateIds = candidates.map((e: any) => e.id);
            const { data: existingMarkRows } = await supabase
              .from('befaq_results')
              .select('exam_id')
              .in('exam_id', candidateIds)
              .in('student_id', classStudentIds)
              .limit(500);
            const markedExamIds = new Set<string>(
              (existingMarkRows || []).map((r: any) => String(r.exam_id))
            );
            latestExam = candidates.find((e: any) => markedExamIds.has(String(e.id))) || null;
          }

          // Promoted-student fallback for Befaq when not locked to an archived year
          if (!latestExam && optYear?.status !== 'archived' && classStudentIds.length > 0) {
            const { data: studentMarkExamRows } = await supabase
              .from('befaq_results')
              .select('exam_id')
              .in('student_id', classStudentIds)
              .limit(500);
            const fallbackExamIds = [
              ...new Set<string>((studentMarkExamRows || []).map((r: any) => String(r.exam_id)).filter(Boolean)),
            ];
            if (fallbackExamIds.length > 0) {
              let fbRes: any = await supabase
                .from('befaq_exams')
                .select('id, exam_name, marhala_id, is_published, academic_year_id, created_at')
                .in('id', fallbackExamIds);
              if (fbRes.error && isMissingColErr(fbRes.error)) {
                fbRes = await supabase
                  .from('befaq_exams')
                  .select('id, exam_name, marhala_id, created_at')
                  .in('id', fallbackExamIds);
              }
              const fbSorted = sortExamRows(fbRes.data || []);
              latestExam = fbSorted[0] || null;
            }
          }
        }

        if (latestExam) {
          if (latestExam.marhala_id && String(latestExam.marhala_id) !== cid) {
            const { data: origClassStudents } = await fetchAllPaginated(() =>
              supabase.from('students').select('id, roll').eq('class_id', latestExam.marhala_id)
            );
            (origClassStudents || []).forEach((st: any) => {
              if (!rollByStudentId.has(String(st.id))) {
                rollByStudentId.set(String(st.id), parseRollNum(st.roll));
              }
            });
          }
          const [{ data: befaqSubs }, { data: allMarksData }] = await Promise.all([
            supabase
              .from('befaq_subjects')
              .select('id, subject_name, total_marks, passing_marks, sort_order')
              .eq('exam_id', latestExam.id)
              .order('sort_order', { ascending: true }),
            fetchAllPaginated(() =>
              supabase
                .from('befaq_results')
                .select('id, student_id, subject_id, marks_obtained')
                .eq('exam_id', latestExam.id)
            ),
          ]);

          const subjectsList: any[] = Array.isArray(befaqSubs) ? befaqSubs : [];
          const totalPossible = subjectsList.reduce(
            (sum: number, s: any) => sum + (Number(s.total_marks) > 0 ? Number(s.total_marks) : 100),
            0
          );

          const marksByStudent = new Map<string, Map<string, any>>();
          (allMarksData || []).forEach((m: any) => {
            if (!m?.student_id || !m?.subject_id) return;
            const sid = String(m.student_id);
            if (!marksByStudent.has(sid)) marksByStudent.set(sid, new Map());
            marksByStudent.get(sid)!.set(String(m.subject_id), m);
          });

          const evaluatedList: Array<{
            id: string;
            totalObtained: number;
            failed: boolean;
            division: string;
            gpa: string;
            hasAnyMark: boolean;
            roll: number;
            subjectsStr: string;
          }> = [];

          marksByStudent.forEach((stdMarkMap, sid) => {
            const hasAnyMark = subjectsList.length > 0
              ? subjectsList.some((s: any) => stdMarkMap.has(String(s.id)))
              : stdMarkMap.size > 0;
            const totalObtained = subjectsList.length > 0
              ? subjectsList.reduce((sum: number, s: any) => {
                  const mk = stdMarkMap.get(String(s.id));
                  return sum + (parseFloat(String(mk?.marks_obtained ?? '0')) || 0);
                }, 0)
              : Array.from(stdMarkMap.values()).reduce(
                  (sum: number, mk: any) => sum + (parseFloat(String(mk?.marks_obtained ?? '0')) || 0),
                  0
                );
            const percentage = totalPossible > 0 ? (totalObtained / totalPossible) * 100 : 0;
            const befaqRes = getBefaqGradeAndGpa(percentage);
            const subjectsStr = subjectsList
              .filter((s: any) => stdMarkMap.has(String(s.id)))
              .map((s: any) => `${s.subject_name}: ${stdMarkMap.get(String(s.id)).marks_obtained}`)
              .join(', ');

            evaluatedList.push({
              id: sid,
              totalObtained: Math.round(totalObtained * 100) / 100,
              failed: befaqRes.failed,
              division: befaqRes.grade,
              gpa: befaqRes.gpa,
              hasAnyMark,
              roll: rollByStudentId.get(sid) || 0,
              subjectsStr,
            });
          });

          evaluatedList.sort((a, b) => {
            if (a.hasAnyMark && !b.hasAnyMark) return -1;
            if (!a.hasAnyMark && b.hasAnyMark) return 1;
            if (a.failed && !b.failed) return 1;
            if (!a.failed && b.failed) return -1;
            const diff = b.totalObtained - a.totalObtained;
            if (Math.abs(diff) > 0.001) return diff;
            return a.roll - b.roll;
          });

          let currentRank = 1;
          let validCount = 0;
          evaluatedList.forEach((std) => {
            if (!std.hasAnyMark) return;
            if (validCount > 0) {
              const prev = evaluatedList[validCount - 1];
              const isTie =
                Math.abs(prev.totalObtained - std.totalObtained) < 0.001 &&
                prev.failed === std.failed;
              if (!isTie) currentRank++;
            }
            validCount++;
            meritPositions[std.id] = currentRank;
            computedExamSummary[std.id] = {
              total_marks: Math.round(totalPossible * 100) / 100,
              obtained_marks: std.totalObtained,
              grade: std.division,
              gpa: std.gpa,
              subjectsStr: std.subjectsStr,
            };
          });

          classStudentsInReq.forEach(s => { examsMap[s.id] = latestExam.exam_name; });
        }
      }
    }

    // 4. Fetch Attendance (Current Month)
    const { data: attendance } = await supabase
      .from('attendance')
      .select('student_id, status')
      .gte('date', `${currentMonth}-01`)
      .in('student_id', studentIds);

    // Combine all data
    const combinedData = students.map(s => {
      const balance = studentBalances[s.id] || { due: 0, paid: 0 };
      const examSummary = computedExamSummary[s.id];

      const totalFull = examSummary?.total_marks ?? 0;
      const totalObtained = examSummary?.obtained_marks ?? 0;
      const grade = examSummary?.grade || '-';
      const gpa = examSummary?.gpa || '-';
      const subjectsStr = examSummary?.subjectsStr || '-';

      // Calculate Attendance Percentage
      const studentAttendance = attendance?.filter(a => a.student_id === s.id) || [];
      const presentCount = studentAttendance.filter(a => a.status === 'present' || a.status === 'late').length;
      const attPercentage = studentAttendance.length > 0 ? Math.round((presentCount / studentAttendance.length) * 100) : undefined;

      const studentExtra = extractStudentExtraFields(s);
      const resolvedFather = (studentExtra.father_name || (s as any).father_name || '').trim();

      return {
        id: s.id,
        student_name: s.student_name,
        father_name: resolvedFather,
        guardian_name: s.guardian_name,
        notes: (s as any).notes || null,
        roll: s.roll,
        class_name: (s.classes as any)?.class_name,
        institution_name: (s.institutions as any)?.name || inst?.name || '',
        due_amount: balance.due,
        paid_amount: balance.paid,
        exam_name: examsMap[s.id] || '-',
        exam_subject: subjectsStr || '-',
        result_grade: grade || '-',
        result_gpa: gpa || '-',
        merit_position: meritPositions[s.id] ? String(meritPositions[s.id]) : '-',
        total_marks: totalFull || 0,
        obtained_marks: totalObtained || 0,
        attendance_percentage: attPercentage || 0,
        month: currentMonth || '-'
      };
    });

    console.log('Fetched shortcode data:', combinedData);
    return combinedData;
  }
};
