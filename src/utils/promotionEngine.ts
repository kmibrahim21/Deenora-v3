import {
  getCombinedComponentFailureDetails,
  getHighSchoolComponentFailureDetails,
  getOptionalBonusMarks,
  getSubjectGradeAndPoint,
  resolvePassMark,
} from "./resultCalculations";

export type RollMode = "keep_old" | "merit_rank";

export interface PromotionCriteriaOption {
  value: string; // "" | "exam:<id>" | "befaq:<id>" | "final_school:<id>" | "final_befaq:<id>" | "final_db:<id>"
  label: string;
  kind: "direct" | "exam" | "befaq" | "final_school" | "final_befaq" | "final_db";
  classId: string;
  academicYearId?: string | null;
  sourceId: string;
  meta?: any;
}

export interface StudentEvalResult {
  hasExam: boolean;
  isPassed: boolean;
  totalObtained: number;
  totalFull: number;
  percentage: number;
  gpa: number;
  failedSubjects: number;
  evaluatedLabel?: string;
}

const BN_NUMS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export const toBengaliNumber = (num: number | string): string =>
  String(num).replace(/\d/g, (d) => BN_NUMS[Number(d)] ?? d);

export const normalizeDigitsToAscii = (val: string): string =>
  val.replace(/[০-৯]/g, (ch) => {
    const idx = BN_NUMS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });

export const formatMeritPosition = (
  pos: number | null | undefined,
  lang: "en" | "bn",
): string => {
  if (!pos || pos < 1) return "—";
  if (lang === "bn") {
    if (pos === 1) return "১ম";
    if (pos === 2) return "২য়";
    if (pos === 3) return "৩য়";
    if (pos === 4) return "৪র্থ";
    if (pos === 5) return "৫ম";
    if (pos === 6) return "৬ষ্ঠ";
    if (pos === 7) return "৭ম";
    if (pos === 8) return "৮ম";
    if (pos === 9) return "৯ম";
    if (pos === 10) return "১০ম";
    return `${toBengaliNumber(pos)}তম`;
  }
  const mod100 = pos % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${pos}th`;
  const mod10 = pos % 10;
  if (mod10 === 1) return `${pos}st`;
  if (mod10 === 2) return `${pos}nd`;
  if (mod10 === 3) return `${pos}rd`;
  return `${pos}th`;
};

const toSafeNumber = (val: any): number => {
  if (val === null || val === undefined || val === "") return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const getEffectiveObtained = (mark: any): number => {
  if (!mark) return 0;
  if (mark.marks_obtained !== undefined && mark.marks_obtained !== null) {
    return toSafeNumber(mark.marks_obtained);
  }
  return (
    toSafeNumber(mark.cq_marks) +
    toSafeNumber(mark.mcq_marks) +
    toSafeNumber(mark.practical_marks) +
    toSafeNumber(mark.ct_marks)
  );
};

export function evaluateStandardExamForStudent(params: {
  studentId: string;
  examSubjects: any[];
  studentMarks: any[];
  resultSystem: string;
  passMarkPercent?: number;
}): StudentEvalResult {
  const {
    examSubjects,
    studentMarks,
    resultSystem,
    passMarkPercent = 0,
  } = params;

  if (!examSubjects || examSubjects.length === 0) {
    return {
      hasExam: true,
      isPassed: true,
      totalObtained: 0,
      totalFull: 0,
      percentage: 0,
      gpa: 0,
      failedSubjects: 0,
    };
  }

  const isHighSchool = resultSystem === "high_school";
  const marksBySubjectId = new Map<string, any>();
  studentMarks.forEach((m) => {
    if (m?.subject_id) marksBySubjectId.set(String(m.subject_id), m);
  });

  const subjectById = new Map<string, any>();
  examSubjects.forEach((s) => {
    if (s?.id) subjectById.set(String(s.id), s);
  });

  const processedIds = new Set<string>();
  let totalObtained = 0;
  let totalFull = 0;
  let failedSubjects = 0;
  let compulsoryPointSum = 0;
  let compulsoryCount = 0;
  let optionalPointBonus = 0;

  for (const sub of examSubjects) {
    const subId = String(sub.id);
    if (processedIds.has(subId)) continue;

    // Check if paired with another subject
    const partnerId = sub.pair_with_id ? String(sub.pair_with_id) : "";
    const partnerSub =
      partnerId && !processedIds.has(partnerId)
        ? subjectById.get(partnerId)
        : examSubjects.find(
            (other) =>
              String(other.id) !== subId &&
              !processedIds.has(String(other.id)) &&
              String(other.pair_with_id || "") === subId,
          );

    if (partnerSub) {
      processedIds.add(subId);
      processedIds.add(String(partnerSub.id));

      const m1 = marksBySubjectId.get(subId);
      const m2 = marksBySubjectId.get(String(partnerSub.id));

      const isOptional = Boolean(sub.is_optional || partnerSub.is_optional);
      const combFull =
        toSafeNumber(sub.full_marks || 100) +
        toSafeNumber(partnerSub.full_marks || 100);
      const combObtained = getEffectiveObtained(m1) + getEffectiveObtained(m2);
      const combPassMark =
        resolvePassMark(sub.pass_marks, toSafeNumber(sub.full_marks || 100)) +
        resolvePassMark(partnerSub.pass_marks, toSafeNumber(partnerSub.full_marks || 100));

      const compFail = isHighSchool
        ? getCombinedComponentFailureDetails(
            [sub, partnerSub],
            [
              { cq: m1?.cq_marks, mcq: m1?.mcq_marks, practical: m1?.practical_marks, ct: m1?.ct_marks },
              { cq: m2?.cq_marks, mcq: m2?.mcq_marks, practical: m2?.practical_marks, ct: m2?.ct_marks },
            ]
          )
        : { anyFailed: false };

      const pct = combFull > 0 ? (combObtained / combFull) * 100 : 0;
      const isSubFailed = compFail.anyFailed || combObtained < combPassMark;
      const gradeInfo = getSubjectGradeAndPoint(pct, !isSubFailed);
      const gradePoint = isSubFailed ? 0 : (Number(gradeInfo.gpa) || 0);

      if (isOptional) {
        totalObtained += getOptionalBonusMarks(combObtained, combFull);
        if (gradePoint > 2) {
          optionalPointBonus += gradePoint - 2;
        }
      } else {
        totalObtained += combObtained;
        totalFull += combFull;
        compulsoryCount += 1;
        if (isSubFailed) {
          failedSubjects += 1;
        } else {
          compulsoryPointSum += gradePoint;
        }
      }
      continue;
    }

    processedIds.add(subId);
    const mark = marksBySubjectId.get(subId);
    const full = toSafeNumber(sub.full_marks || 100);
    const obtained = getEffectiveObtained(mark);
    const passMark = resolvePassMark(sub.pass_marks, full);
    const isOptional = Boolean(sub.is_optional);

    const compFail = isHighSchool
      ? getHighSchoolComponentFailureDetails(sub, {
          cq: mark?.cq_marks,
          mcq: mark?.mcq_marks,
          practical: mark?.practical_marks,
          ct: mark?.ct_marks,
        })
      : { anyFailed: false };

    const pct = full > 0 ? (obtained / full) * 100 : 0;
    const isSubFailed = compFail.anyFailed || obtained < passMark;
    const gradeInfo = getSubjectGradeAndPoint(pct, !isSubFailed);
    const gradePoint = isSubFailed ? 0 : (Number(gradeInfo.gpa) || 0);

    if (isOptional) {
      // Optional / 4th subject NEVER fails the student
      totalObtained += getOptionalBonusMarks(obtained, full);
      if (gradePoint > 2) {
        optionalPointBonus += gradePoint - 2;
      }
    } else {
      totalObtained += obtained;
      totalFull += full;
      compulsoryCount += 1;
      if (isSubFailed) {
        failedSubjects += 1;
      } else {
        compulsoryPointSum += gradePoint;
      }
    }
  }

  const percentage = totalFull > 0 ? (totalObtained / totalFull) * 100 : 0;
  const rawGpa =
    failedSubjects > 0 || compulsoryCount === 0
      ? 0
      : Math.min(5, (compulsoryPointSum + optionalPointBonus) / compulsoryCount);
  const gpa = Number(rawGpa.toFixed(2));

  const isPassed =
    failedSubjects === 0 &&
    (passMarkPercent <= 0 || percentage >= passMarkPercent);

  return {
    hasExam: true,
    isPassed,
    totalObtained: Number(totalObtained.toFixed(2)),
    totalFull: Number(totalFull.toFixed(2)),
    percentage: Number(percentage.toFixed(2)),
    gpa,
    failedSubjects,
  };
}

export function evaluateBefaqExamForStudent(params: {
  studentId: string;
  befaqSubjects: any[];
  studentBefaqMarks: any[];
  passMarkPercent?: number;
}): StudentEvalResult {
  const { befaqSubjects, studentBefaqMarks, passMarkPercent = 0 } = params;

  const marksBySubjectId = new Map<string, any>();
  studentBefaqMarks.forEach((m) => {
    if (m?.subject_id) marksBySubjectId.set(String(m.subject_id), m);
  });

  if (!befaqSubjects || befaqSubjects.length === 0) {
    // Fallback when marks exist without subject definitions
    let totalObtained = 0;
    let totalFull = 0;
    let failedSubjects = 0;
    studentBefaqMarks.forEach((m) => {
      const obt = toSafeNumber(m.marks_obtained);
      const full = toSafeNumber(m.full_marks || 100);
      totalObtained += obt;
      totalFull += full;
      const pm = resolvePassMark(m.pass_marks, full);
      if (obt < pm) failedSubjects += 1;
    });
    const percentage = totalFull > 0 ? (totalObtained / totalFull) * 100 : 0;
    const isPassed =
      failedSubjects === 0 &&
      (passMarkPercent <= 0 || percentage >= passMarkPercent);
    return {
      hasExam: true,
      isPassed,
      totalObtained: Number(totalObtained.toFixed(2)),
      totalFull: Number(totalFull.toFixed(2)),
      percentage: Number(percentage.toFixed(2)),
      gpa: 0,
      failedSubjects,
    };
  }

  let totalObtained = 0;
  let totalFull = 0;
  let failedSubjects = 0;

  for (const sub of befaqSubjects) {
    const mark = marksBySubjectId.get(String(sub.id));
    const full = toSafeNumber(sub.full_marks || 100);
    const obt = toSafeNumber(mark?.marks_obtained);
    const passMark = resolvePassMark(sub.pass_marks, full);
    const isOptional = Boolean(sub.is_optional);

    if (isOptional) {
      totalObtained += getOptionalBonusMarks(obt, full);
    } else {
      totalObtained += obt;
      totalFull += full;
      if (obt < passMark) failedSubjects += 1;
    }
  }

  const percentage = totalFull > 0 ? (totalObtained / totalFull) * 100 : 0;
  const isPassed =
    failedSubjects === 0 &&
    (passMarkPercent <= 0 || percentage >= passMarkPercent);

  return {
    hasExam: true,
    isPassed,
    totalObtained: Number(totalObtained.toFixed(2)),
    totalFull: Number(totalFull.toFixed(2)),
    percentage: Number(percentage.toFixed(2)),
    gpa: 0,
    failedSubjects,
  };
}

export function evaluateCombinedFinalResultForStudent(params: {
  studentId: string;
  constituentExams: { exam_id: string; weight: number }[];
  examSubjectsByExamId: Map<string, any[]>;
  examMarksByExamId: Map<string, any[]>;
  isBefaq: boolean;
  resultSystem: string;
  passMarkPercent?: number;
}): StudentEvalResult {
  const {
    studentId,
    constituentExams,
    examSubjectsByExamId,
    examMarksByExamId,
    isBefaq,
    resultSystem,
    passMarkPercent = 0,
  } = params;

  if (!constituentExams || constituentExams.length === 0) {
    return {
      hasExam: true,
      isPassed: true,
      totalObtained: 0,
      totalFull: 0,
      percentage: 0,
      gpa: 0,
      failedSubjects: 0,
    };
  }

  const totalWeight = constituentExams.reduce(
    (sum, ex) => sum + (toSafeNumber(ex.weight) > 0 ? toSafeNumber(ex.weight) : 0),
    0,
  );
  const safeWeightSum = totalWeight > 0 ? totalWeight : constituentExams.length;

  let weightedObtained = 0;
  let weightedFull = 0;
  let weightedGpaSum = 0;
  let totalFailed = 0;
  let validExamsCount = 0;

  for (const cfg of constituentExams) {
    const exId = String(cfg.exam_id);
    const weightRatio =
      (totalWeight > 0 ? toSafeNumber(cfg.weight) : 1) / safeWeightSum;
    const subjects = examSubjectsByExamId.get(exId) || [];
    const allMarks = examMarksByExamId.get(exId) || [];
    const studentMarks = allMarks.filter((m) => m.student_id === studentId);

    const evalRes = isBefaq
      ? evaluateBefaqExamForStudent({
          studentId,
          befaqSubjects: subjects,
          studentBefaqMarks: studentMarks,
          passMarkPercent: 0,
        })
      : evaluateStandardExamForStudent({
          studentId,
          examSubjects: subjects,
          studentMarks,
          resultSystem,
          passMarkPercent: 0,
        });

    validExamsCount += 1;
    weightedObtained += evalRes.totalObtained * weightRatio;
    weightedFull += evalRes.totalFull * weightRatio;
    weightedGpaSum += evalRes.gpa * weightRatio;
    totalFailed += evalRes.failedSubjects;
  }

  const percentage =
    weightedFull > 0 ? (weightedObtained / weightedFull) * 100 : 0;
  const gpa =
    totalFailed > 0 || validExamsCount === 0
      ? 0
      : Number(Math.min(5, weightedGpaSum).toFixed(2));
  const isPassed =
    totalFailed === 0 &&
    (passMarkPercent <= 0 || percentage >= passMarkPercent);

  return {
    hasExam: true,
    isPassed,
    totalObtained: Number(weightedObtained.toFixed(2)),
    totalFull: Number(weightedFull.toFixed(2)),
    percentage: Number(percentage.toFixed(2)),
    gpa,
    failedSubjects: totalFailed,
  };
}

export function assignMeritAndRolls<T extends Record<string, any>>(
  rows: T[],
  options: {
    rollMode: RollMode;
    existingMaxRollByClass?: Record<string, number>;
    occupiedRollsByClass?: Record<string, number[]>;
    isGradingSystem: boolean;
  },
): T[] {
  const { rollMode, occupiedRollsByClass, isGradingSystem } = options;

  // Group selected promoted/retained students by target next_class_id
  // and selected graduated students by current_class_id for merit badge display
  const promotedByTargetClass = new Map<string, number[]>();
  const retainedByTargetClass = new Map<string, number[]>();
  const graduatedByCurrentClass = new Map<string, number[]>();

  rows.forEach((row, idx) => {
    if (row.selected === false) return;

    if (
      row.result_status === "promoted" &&
      row.next_class_id &&
      row.next_class_id !== "graduated"
    ) {
      const list = promotedByTargetClass.get(row.next_class_id) || [];
      list.push(idx);
      promotedByTargetClass.set(row.next_class_id, list);
    } else if (
      row.result_status === "retained" &&
      row.next_class_id &&
      row.next_class_id !== "graduated"
    ) {
      const list = retainedByTargetClass.get(row.next_class_id) || [];
      list.push(idx);
      retainedByTargetClass.set(row.next_class_id, list);
    } else if (row.result_status === "graduated" && row.current_class_id) {
      const list = graduatedByCurrentClass.get(row.current_class_id) || [];
      list.push(idx);
      graduatedByCurrentClass.set(row.current_class_id, list);
    }
  });

  const compareByMerit = (idxA: number, idxB: number): number => {
    const a = rows[idxA];
    const b = rows[idxB];

    if (isGradingSystem && (a.has_exam || b.has_exam)) {
      const gpaDiff = toSafeNumber(b.gpa) - toSafeNumber(a.gpa);
      if (Math.abs(gpaDiff) > 0.0001) return gpaDiff;
    }

    if (a.has_exam || b.has_exam) {
      const obtDiff =
        toSafeNumber(b.total_obtained) - toSafeNumber(a.total_obtained);
      if (Math.abs(obtDiff) > 0.0001) return obtDiff;

      const pctDiff =
        toSafeNumber(b.percentage_num) - toSafeNumber(a.percentage_num);
      if (Math.abs(pctDiff) > 0.0001) return pctDiff;

      const attDiff =
        toSafeNumber(b.attendance_pct) - toSafeNumber(a.attendance_pct);
      if (Math.abs(attDiff) > 0.0001) return attDiff;
    }

    const rollA = Number(normalizeDigitsToAscii(String(a.roll ?? ""))) || 999999;
    const rollB = Number(normalizeDigitsToAscii(String(b.roll ?? ""))) || 999999;
    if (rollA !== rollB) return rollA - rollB;

    return String(a.student_name || "").localeCompare(String(b.student_name || ""));
  };

  const compareByExistingRoll = (idxA: number, idxB: number): number => {
    const a = rows[idxA];
    const b = rows[idxB];
    const rollA = Number(normalizeDigitsToAscii(String(a.roll ?? ""))) || 999999;
    const rollB = Number(normalizeDigitsToAscii(String(b.roll ?? ""))) || 999999;
    if (rollA !== rollB) return rollA - rollB;
    return String(a.student_name || "").localeCompare(String(b.student_name || ""));
  };

  const nextRows = rows.map((row) => ({
    ...row,
    merit_position: null as number | null,
    new_roll:
      row.roll !== undefined && row.roll !== null ? String(row.roll) : "",
  }));

  const targetClassIds = new Set<string>([
    ...promotedByTargetClass.keys(),
    ...retainedByTargetClass.keys(),
  ]);

  targetClassIds.forEach((targetClassId) => {
    const usedRolls = new Set<number>();
    const preOccupied = occupiedRollsByClass?.[targetClassId] || [];
    preOccupied.forEach((r) => {
      if (Number.isFinite(r) && r > 0) usedRolls.add(Math.trunc(r));
    });

    const pickNextAvailableRoll = (startAt = 1): number => {
      let candidate = startAt > 0 ? startAt : 1;
      while (usedRolls.has(candidate)) {
        candidate += 1;
      }
      usedRolls.add(candidate);
      return candidate;
    };

    // Priority 1: Selected incoming promoted students get merit rolls 1, 2, 3...
    const promotedIndices = promotedByTargetClass.get(targetClassId) || [];
    const sortedPromoted = [...promotedIndices].sort(compareByMerit);
    let nextCandidate = 1;
    sortedPromoted.forEach((rowIdx, rankIdx) => {
      const rank = rankIdx + 1;
      nextRows[rowIdx].merit_position = rank;
      if (rollMode === "merit_rank") {
        const assigned = pickNextAvailableRoll(nextCandidate);
        nextRows[rowIdx].new_roll = String(assigned);
        nextCandidate = assigned + 1;
      }
    });

    // Priority 2: Retained students staying in this class get subsequent unused rolls
    // so they never steal Roll 1 from Merit #1 when rollMode === "merit_rank"
    if (rollMode === "merit_rank") {
      const retainedIndices = retainedByTargetClass.get(targetClassId) || [];
      if (retainedIndices.length > 0 && sortedPromoted.length > 0) {
        const sortedRetained = [...retainedIndices].sort(compareByExistingRoll);
        sortedRetained.forEach((rowIdx) => {
          const assigned = pickNextAvailableRoll(nextCandidate);
          nextRows[rowIdx].new_roll = String(assigned);
          nextCandidate = assigned + 1;
        });
      }
    }
  });

  graduatedByCurrentClass.forEach((indices) => {
    const sorted = [...indices].sort(compareByMerit);
    sorted.forEach((rowIdx, rankIdx) => {
      nextRows[rowIdx].merit_position = rankIdx + 1;
    });
  });

  // Sort final preview rows nicely: by current class order (preserved via original order) and then merit_position / roll
  return nextRows;
}
