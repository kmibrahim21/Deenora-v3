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
