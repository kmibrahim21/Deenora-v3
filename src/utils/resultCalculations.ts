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

export const hasHighSchoolComponentFailure = (
  subject: {
    cq_full_marks?: number | string | null;
    mcq_full_marks?: number | string | null;
    practical_full_marks?: number | string | null;
  },
  marks: {
    cq?: unknown;
    mcq?: unknown;
    practical?: unknown;
  }
): boolean => {
  const cqFull = Number(subject?.cq_full_marks || 0);
  const mcqFull = Number(subject?.mcq_full_marks || 0);
  const prFull = Number(subject?.practical_full_marks || 0);

  if (cqFull > 0 && (Number(marks?.cq) || 0) < getComponentPassMark(cqFull)) {
    return true;
  }
  if (mcqFull > 0 && (Number(marks?.mcq) || 0) < getComponentPassMark(mcqFull)) {
    return true;
  }
  if (prFull > 0 && (Number(marks?.practical) || 0) < getComponentPassMark(prFull)) {
    return true;
  }
  return false;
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
