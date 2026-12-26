export const getComponentPassMark = (fullMarks: number): number => {
  const num = Number(fullMarks);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 0.33);
};

export const resolvePassMark = (rawPass: unknown, fullMarks: number): number => {
  const safeFull = Number(fullMarks);
  const effectiveFull = Number.isFinite(safeFull) && safeFull > 0 ? safeFull : 100;
  if (rawPass === null || rawPass === undefined || String(rawPass).trim() === '') {
    return getComponentPassMark(effectiveFull);
  }
  const parsed = Number(rawPass);
  return !Number.isNaN(parsed) && parsed >= 0 && parsed <= effectiveFull
    ? parsed
    : getComponentPassMark(effectiveFull);
};

export interface ComponentFailureDetail {
  cqFailed: boolean;
  mcqFailed: boolean;
  practicalFailed: boolean;
  ctFailed: boolean;
  anyFailed: boolean;
}

export const getHighSchoolComponentFailureDetails = (
  subject: {
    cq_full_marks?: number | string | null;
    mcq_full_marks?: number | string | null;
    practical_full_marks?: number | string | null;
    ct_full_marks?: number | string | null;
    cq_pass_marks?: number | string | null;
    mcq_pass_marks?: number | string | null;
    practical_pass_marks?: number | string | null;
    ct_pass_marks?: number | string | null;
  },
  marks: {
    cq?: unknown;
    mcq?: unknown;
    practical?: unknown;
    ct?: unknown;
  }
): ComponentFailureDetail => {
  const cqPass = Number(subject?.cq_pass_marks || 0);
  const mcqPass = Number(subject?.mcq_pass_marks || 0);
  const prPass = Number(subject?.practical_pass_marks || 0);
  const ctPass = Number(subject?.ct_pass_marks || 0);

  const cqFailed = cqPass > 0 && (Number(marks?.cq) || 0) < cqPass;
  const mcqFailed = mcqPass > 0 && (Number(marks?.mcq) || 0) < mcqPass;
  const practicalFailed = prPass > 0 && (Number(marks?.practical) || 0) < prPass;
  const ctFailed = ctPass > 0 && (Number(marks?.ct) || 0) < ctPass;

  return {
    cqFailed,
    mcqFailed,
    practicalFailed,
    ctFailed,
    anyFailed: cqFailed || mcqFailed || practicalFailed || ctFailed,
  };
};

export const hasHighSchoolComponentFailure = (
  subject: {
    cq_full_marks?: number | string | null;
    mcq_full_marks?: number | string | null;
    practical_full_marks?: number | string | null;
    ct_full_marks?: number | string | null;
    cq_pass_marks?: number | string | null;
    mcq_pass_marks?: number | string | null;
    practical_pass_marks?: number | string | null;
    ct_pass_marks?: number | string | null;
  },
  marks: {
    cq?: unknown;
    mcq?: unknown;
    practical?: unknown;
    ct?: unknown;
  }
): boolean => {
  return getHighSchoolComponentFailureDetails(subject, marks).anyFailed;
};

export const getCombinedComponentFailureDetails = (
  subjects: Array<{
    cq_pass_marks?: number | string | null;
    mcq_pass_marks?: number | string | null;
    practical_pass_marks?: number | string | null;
    ct_pass_marks?: number | string | null;
  }>,
  marksList: Array<{
    cq?: unknown;
    mcq?: unknown;
    practical?: unknown;
    ct?: unknown;
  }>
): ComponentFailureDetail => {
  let combinedCqPass = 0;
  let combinedMcqPass = 0;
  let combinedPrPass = 0;
  let combinedCtPass = 0;
  let combinedCq = 0;
  let combinedMcq = 0;
  let combinedPr = 0;
  let combinedCt = 0;

  subjects.forEach((sub, idx) => {
    const cqP = Number(sub?.cq_pass_marks || 0);
    const mcqP = Number(sub?.mcq_pass_marks || 0);
    const prP = Number(sub?.practical_pass_marks || 0);
    const ctP = Number(sub?.ct_pass_marks || 0);
    if (cqP > 0) combinedCqPass += cqP;
    if (mcqP > 0) combinedMcqPass += mcqP;
    if (prP > 0) combinedPrPass += prP;
    if (ctP > 0) combinedCtPass += ctP;

    const mk = marksList[idx];
    combinedCq += Number(mk?.cq) || 0;
    combinedMcq += Number(mk?.mcq) || 0;
    combinedPr += Number(mk?.practical) || 0;
    combinedCt += Number(mk?.ct) || 0;
  });

  const cqFailed = combinedCqPass > 0 && combinedCq < combinedCqPass;
  const mcqFailed = combinedMcqPass > 0 && combinedMcq < combinedMcqPass;
  const practicalFailed = combinedPrPass > 0 && combinedPr < combinedPrPass;
  const ctFailed = combinedCtPass > 0 && combinedCt < combinedCtPass;

  return {
    cqFailed,
    mcqFailed,
    practicalFailed,
    ctFailed,
    anyFailed: cqFailed || mcqFailed || practicalFailed || ctFailed,
  };
};

export const getOptionalBonusMarks = (obtained: number, fullMarks: number): number => {
  const safeFull = Number(fullMarks) > 0 ? Number(fullMarks) : 100;
  const safeObtained = Number(obtained) || 0;
  return Math.max(0, safeObtained - safeFull * 0.4);
};

export const getSubjectGradeAndPoint = (
  scorePercentage: number,
  passed: boolean
): { gpa: string; grade: string } => {
  if (!passed) return { gpa: '0.00', grade: 'F' };
  if (scorePercentage >= 80) return { gpa: '5.00', grade: 'A+' };
  if (scorePercentage >= 70) return { gpa: '4.00', grade: 'A' };
  if (scorePercentage >= 60) return { gpa: '3.50', grade: 'A-' };
  if (scorePercentage >= 50) return { gpa: '3.00', grade: 'B' };
  if (scorePercentage >= 40) return { gpa: '2.00', grade: 'C' };
  return { gpa: '1.00', grade: 'D' };
};

export const getBefaqGradeAndGpa = (
  avgPercentage: number
): { grade: string; gpa: string; failed: boolean } => {
  if (avgPercentage >= 80) return { grade: 'মুমতায', gpa: '5.00', failed: false };
  if (avgPercentage >= 65) return { grade: 'জা. জিদ্দান', gpa: '4.00', failed: false };
  if (avgPercentage >= 50) return { grade: 'জায়্যিদ', gpa: '3.00', failed: false };
  if (avgPercentage >= 35) return { grade: 'মাকবুল', gpa: '2.00', failed: false };
  return { grade: 'রাসিব', gpa: '0.00', failed: true };
};

export const resolveResultEngine = (
  exam: any,
  madrasah: any,
  explicitClassId?: string
): { isBefaq: boolean; isHighSchool: boolean; isGpa: boolean; effectiveEngine: 'befaq' | 'high_school' | 'gpa' } => {
  let configObj = madrasah?.config_json as any;
  if (typeof configObj === 'string') {
    try { configObj = JSON.parse(configObj); } catch (e) { configObj = {}; }
  }
  const config = (typeof configObj === 'object' && configObj !== null) ? configObj : {};
  const classId = explicitClassId || exam?.class_id || exam?.marhala_id;
  const classEngine = classId ? config?.class_result_engines?.[classId] : undefined;

  const isGpaToken = (val: unknown) =>
    val === 'gpa' || val === 'school' || val === 'grading' || val === 'grading_optional';

  // 1. Explicit exam-level result_engine override
  if (exam?.result_engine) {
    if (exam.result_engine === 'befaq') return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };
    if (exam.result_engine === 'high_school') return { isBefaq: false, isHighSchool: true, isGpa: false, effectiveEngine: 'high_school' };
    if (isGpaToken(exam.result_engine)) return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
  }

  // 2. Explicit exam is_befaq boolean flag
  if (exam?.is_befaq === true) return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };
  if (exam?.is_befaq === false) {
    if (classEngine === 'high_school') return { isBefaq: false, isHighSchool: true, isGpa: false, effectiveEngine: 'high_school' };
    if (isGpaToken(classEngine)) return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
    if (config?.result_system === 'high_school' || config?.result_engine === 'high_school') {
      return { isBefaq: false, isHighSchool: true, isGpa: false, effectiveEngine: 'high_school' };
    }
    return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
  }

  // 3. Class-level engine configuration (e.g. from Exam Settings)
  if (classEngine) {
    if (classEngine === 'befaq') return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };
    if (classEngine === 'high_school') return { isBefaq: false, isHighSchool: true, isGpa: false, effectiveEngine: 'high_school' };
    if (isGpaToken(classEngine)) return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
  }

  // 4. Marhala presence without class_id indicates Befaq
  if (exam?.marhala_id !== undefined && !exam?.class_id) {
    return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };
  }

  // 5. Institution-level defaults (note: result_system='high_school' takes precedence over generic result_engine='school')
  if (config?.result_system === 'high_school' || config?.result_engine === 'high_school') {
    return { isBefaq: false, isHighSchool: true, isGpa: false, effectiveEngine: 'high_school' };
  }

  if (madrasah?.institution_type === 'school') {
    return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
  }

  const instEngine = config?.result_engine || config?.result_system;
  if (isGpaToken(instEngine)) return { isBefaq: false, isHighSchool: false, isGpa: true, effectiveEngine: 'gpa' };
  if (instEngine === 'befaq') return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };

  // Default fallback for madrasah
  return { isBefaq: true, isHighSchool: false, isGpa: false, effectiveEngine: 'befaq' };
};

