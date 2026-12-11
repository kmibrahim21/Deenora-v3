
import { supabase } from 'lib/supabase';
import { extractStudentExtraFields } from 'utils/studentExtraFields';
import { getTodayMonthString } from 'utils/calendarUtils';
import { isStructureApplicableForMonth } from 'utils/feeCategoryHelper';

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
  fetchShortcodeData: async (institutionId: string, studentIds: string[]) => {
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

    // 3. Fetch Latest Exam Results specific to each class
    const resultEngine = instConfig?.result_engine || 'school';

    const classIds = [...new Set(students.map(s => s.class_id).filter(Boolean))];
    let marks: any[] = [];
    let examsMap: Record<string, string> = {}; // student_id -> latest exam name
    let meritPositions: Record<string, number> = {}; // student_id -> rank

    if (resultEngine === 'school') {
      for (const cid of classIds) {
        let latestExam: any = null;
        const { data: pubExam, error: pubErr } = await supabase
          .from('exams')
          .select('id, exam_name')
          .eq('class_id', cid)
          .eq('is_published', true)
          .order('exam_date', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!pubErr && pubExam) {
          latestExam = pubExam;
        } else {
          const { data: anyExam } = await supabase
            .from('exams')
            .select('id, exam_name')
            .eq('class_id', cid)
            .order('exam_date', { ascending: false })
            .limit(1)
            .maybeSingle();
          latestExam = anyExam;
        }

         if (latestExam) {
           // To calculate merit position, we need marks for ALL students in this class for this exam
           const { data: allMarksData } = await supabase
             .from('exam_marks')
             .select('student_id, exam_id, marks_obtained, exam_subjects(id, full_marks, subject_name, pass_marks, is_optional)')
             .eq('exam_id', latestExam.id);

           if (allMarksData) {
             // Calculate totals for everyone in class to determine rank
             const totals: Record<string, { obtained: number, full: number, hasFailed: boolean }> = {};
             allMarksData.forEach(m => {
               if (!totals[m.student_id]) totals[m.student_id] = { obtained: 0, full: 0, hasFailed: false };
               const subObj: any = Array.isArray(m.exam_subjects) ? m.exam_subjects[0] : m.exam_subjects;
               const fMarks = Number(subObj?.full_marks || 100);
               const pMarks = Number(subObj?.pass_marks || Math.ceil(fMarks * 0.33));
               const obtained = Number(m.marks_obtained || 0);

               totals[m.student_id].obtained += obtained;
               totals[m.student_id].full += fMarks;
               if (!subObj?.is_optional && obtained < pMarks) {
                 totals[m.student_id].hasFailed = true;
               }
             });

             // Sort by pass status then obtained marks descending
             const sortedStudents = Object.entries(totals)
               .map(([id, t]) => ({ id, obtained: t.obtained, hasFailed: t.hasFailed }))
               .sort((a, b) => {
                 if (!a.hasFailed && b.hasFailed) return -1;
                 if (a.hasFailed && !b.hasFailed) return 1;
                 return b.obtained - a.obtained;
               });

             let currentRank = 1;
             sortedStudents.forEach((st, index) => {
               if (index > 0) {
                 const prev = sortedStudents[index - 1];
                 const isTie = prev.hasFailed === st.hasFailed && Math.abs(prev.obtained - st.obtained) < 0.001;
                 if (!isTie) {
                   currentRank++;
                 }
               }
               meritPositions[st.id] = currentRank;
             });

             // Filter marks for requested students only to add to 'marks' array (for grade calculation later)
             const filteredMarks = allMarksData.filter(m => studentIds.includes(m.student_id));
             const normalizedMarks = filteredMarks.map(m => {
               const subjectObj: any = Array.isArray(m.exam_subjects) ? m.exam_subjects[0] : m.exam_subjects;
               return {
                 student_id: m.student_id,
                 exam_id: m.exam_id,
                 marks_obtained: m.marks_obtained,
                 exam_subjects: {
                   id: subjectObj?.id,
                   full_marks: subjectObj?.full_marks || 100,
                   subject_name: subjectObj?.subject_name || '',
                   pass_marks: subjectObj?.pass_marks || 33,
                   is_optional: subjectObj?.is_optional || false
                 }
               };
             });
             marks.push(...normalizedMarks);

             const classStudentsInReq = students.filter(s => s.class_id === cid);
             classStudentsInReq.forEach(s => examsMap[s.id] = latestExam.exam_name);
           }
        }
      }
    } else if (resultEngine === 'befaq') {
      for (const cid of classIds) {
        let latestExam: any = null;
        const { data: pubExam, error: pubErr } = await supabase
          .from('befaq_exams')
          .select('id, exam_name')
          .eq('marhala_id', cid)
          .eq('is_published', true)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!pubErr && pubExam) {
          latestExam = pubExam;
        } else {
          const { data: anyExam } = await supabase
            .from('befaq_exams')
            .select('id, exam_name')
            .eq('marhala_id', cid)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          latestExam = anyExam;
        }

        if (latestExam) {
           const { data: allMarksData } = await supabase
             .from('befaq_results')
             .select('student_id, marks_obtained, befaq_subjects(total_marks, subject_name)')
             .eq('exam_id', latestExam.id);

           if (allMarksData) {
             const totals: Record<string, { obtained: number, full: number, hasFailed: boolean }> = {};
             allMarksData.forEach(m => {
               if (!totals[m.student_id]) totals[m.student_id] = { obtained: 0, full: 0, hasFailed: false };
               const subObj: any = Array.isArray(m.befaq_subjects) ? m.befaq_subjects[0] : m.befaq_subjects;
               const fMarks = Number(subObj?.total_marks || 100);
               const pMarks = Math.ceil(fMarks * 0.33);
               const obtained = Number(m.marks_obtained || 0);

               totals[m.student_id].obtained += obtained;
               totals[m.student_id].full += fMarks;
               if (obtained < pMarks) {
                 totals[m.student_id].hasFailed = true;
               }
             });

             const sortedStudents = Object.entries(totals)
               .map(([id, t]) => ({ id, obtained: t.obtained, hasFailed: t.hasFailed }))
               .sort((a, b) => {
                 if (!a.hasFailed && b.hasFailed) return -1;
                 if (a.hasFailed && !b.hasFailed) return 1;
                 return b.obtained - a.obtained;
               });

             let currentRank = 1;
             sortedStudents.forEach((st, index) => {
               if (index > 0) {
                 const prev = sortedStudents[index - 1];
                 const isTie = prev.hasFailed === st.hasFailed && Math.abs(prev.obtained - st.obtained) < 0.001;
                 if (!isTie) {
                   currentRank++;
                 }
               }
               meritPositions[st.id] = currentRank;
             });

             const filteredMarks = allMarksData.filter(m => studentIds.includes(m.student_id));
             const normalizedMarks = filteredMarks.map(m => ({
               student_id: m.student_id,
               marks_obtained: m.marks_obtained,
               exam_subjects: {
                 full_marks: Array.isArray(m.befaq_subjects)
                   ? (m.befaq_subjects[0]?.total_marks || 100)
                   : ((m.befaq_subjects as any)?.total_marks || 100),
                 subject_name: Array.isArray(m.befaq_subjects)
                   ? (m.befaq_subjects[0]?.subject_name || '')
                   : ((m.befaq_subjects as any)?.subject_name || '')
               }
             }));
             marks.push(...normalizedMarks);
           }
           const classStudentsInReq = students.filter(s => s.class_id === cid);
           classStudentsInReq.forEach(s => examsMap[s.id] = latestExam.exam_name);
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

      const classStudentsMarks = marks.filter(m => {
        const sm = students.find(st => st.id === m.student_id);
        return sm?.class_id === s.class_id;
      });

      const uniqueSubjectsMap = new Map();
      classStudentsMarks.forEach(m => {
        if (m.exam_subjects && m.exam_subjects.subject_name) {
          if (!uniqueSubjectsMap.has(m.exam_subjects.subject_name)) {
            uniqueSubjectsMap.set(m.exam_subjects.subject_name, m.exam_subjects);
          }
        }
      });
      const allClassSubjects = Array.from(uniqueSubjectsMap.values());

      const studentMarks = marks.filter(m => m.student_id === s.id);

      let totalObtained = 0;
      let totalFull = 0;

      let pointsSum = 0;
      let numMainSubjects = 0;
      let hasFailedSub = false;
      const resultSystem = instConfig?.class_result_systems?.[s.class_id] || instConfig?.result_system || 'grading';

      allClassSubjects.forEach(sub => {
         const m = studentMarks.find(sm => sm.exam_subjects?.subject_name === sub.subject_name);
         const obtained = m ? Number(m.marks_obtained || 0) : 0;
         const full = Number(sub.full_marks || 100);
         const pass = Number(sub.pass_marks || 33);
         const currentExamId = m?.exam_id || studentMarks[0]?.exam_id;
         const studentOptSubId = (resultSystem === 'high_school')
           ? ((currentExamId ? instConfig?.exam_student_optional_subjects?.[currentExamId]?.[s.id] : undefined)
              || instConfig?.class_student_optional_subjects?.[s.class_id]?.[s.id])
           : undefined;

         const isOptional = (resultSystem === 'high_school' && studentOptSubId !== undefined)
           ? (studentOptSubId === sub.id)
           : Boolean(sub.is_optional);
         const isOptionalEffectively = isOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');

         totalObtained += obtained;
         totalFull += full;

         const pct = full > 0 ? (obtained / full) * 100 : 0;
         const failed = obtained < pass;

         if (!isOptionalEffectively && failed) {
           hasFailedSub = true;
         }

         let gp = 0.00;
         if (!failed) {
           if (pct >= 80) gp = 5.00;
           else if (pct >= 70) gp = 4.00;
           else if (pct >= 60) gp = 3.50;
           else if (pct >= 50) gp = 3.00;
           else if (pct >= 40) gp = 2.00;
           else gp = 1.00;
         }

         if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
           if (!isOptional) {
             pointsSum += gp;
             numMainSubjects++;
           } else {
             if (gp > 2) pointsSum += (gp - 2);
           }
         } else {
           pointsSum += gp;
           numMainSubjects++;
         }
      });

      const percentage = totalFull > 0 ? (totalObtained / totalFull) * 100 : 0;

      let grade = '-';
      let gpa = '-';

      if (totalFull > 0) {
        if (resultEngine === 'befaq' || resultEngine === 'qawmi_custom') {
          if (percentage >= 80) grade = 'মুমতায';
          else if (percentage >= 65) grade = 'জা. জিদ্দান';
          else if (percentage >= 50) grade = 'জায়্যিদ';
          else if (percentage >= 35) grade = 'মাকবুল';
          else grade = 'রাসিব';
        } else {
          // School system logic
          if (resultSystem === 'hifz' || resultSystem === 'marks') {
            if (hasFailedSub) {
              grade = 'F';
              gpa = '0.00';
            } else {
              if (percentage >= 80) { grade = 'A+'; gpa = '5.00'; }
              else if (percentage >= 70) { grade = 'A'; gpa = '4.00'; }
              else if (percentage >= 60) { grade = 'A-'; gpa = '3.50'; }
              else if (percentage >= 50) { grade = 'B'; gpa = '3.00'; }
              else if (percentage >= 40) { grade = 'C'; gpa = '2.00'; }
              else if (percentage >= 33) { grade = 'D'; gpa = '1.00'; }
              else { grade = 'F'; gpa = '0.00'; }
            }
          } else { // grading or grading_optional
            if (numMainSubjects > 0) {
              if (hasFailedSub) {
                grade = 'F';
                gpa = '0.00';
              } else {
                let avgGp = pointsSum / numMainSubjects;
                if (avgGp > 5.0) avgGp = 5.0;
                gpa = avgGp.toFixed(2);

                if (avgGp >= 5.0) grade = 'A+';
                else if (avgGp >= 4.0) grade = 'A';
                else if (avgGp >= 3.5) grade = 'A-';
                else if (avgGp >= 3.0) grade = 'B';
                else if (avgGp >= 2.0) grade = 'C';
                else if (avgGp >= 1.0) grade = 'D';
                else grade = 'F';
              }
            }
          }
        }
      }

      // Calculate Subject-wise Marks String
      const subjectsStr = studentMarks
        .filter(m => m.exam_subjects?.subject_name)
        .map(m => `${m.exam_subjects.subject_name}: ${m.marks_obtained}`)
        .join(', ');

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
