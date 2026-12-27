
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import {
  resolvePassMark,
  hasHighSchoolComponentFailure,
  getHighSchoolComponentFailureDetails,
  getCombinedComponentFailureDetails,
  getSubjectGradeAndPoint,
  getOptionalBonusMarks,
} from '../src/utils/resultCalculations.js';
import {
  applyStrictCors,
  getClientIp,
  checkSlidingRateLimit,
  resetSlidingRateLimit,
  signParentToken,
  verifyParentToken,
  extractParentTokenFromReq,
  setParentSessionCookie,
  clearParentSessionCookie,
  phonesEquivalent,
  PARENT_RATE_LIMIT_BANGLA_MSG,
  PARENT_RELOGIN_BANGLA_MSG,
} from '../lib/api-security.js';

const supabase = getSupabaseAdmin();

const PARENT_LOGIN_FAIL_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const PARENT_LOGIN_MAX_FAILS_PER_IP = 10;
const PARENT_LEGACY_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const PARENT_LEGACY_MAX_REQ_PER_IP = 8;
const PARENT_AUTH_WINDOW_MS = 60 * 1000; // 1 minute
const PARENT_AUTH_MAX_REQ_PER_MIN = 60;

function roundTwo(val: number): number {
  return Math.round(val * 100) / 100;
}

function parseNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function isMissingColErr(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the .* column/i.test(msg)
  );
}

function getOverallGradeFromGpa(gpa: number, isPassed: boolean): string {
  if (!isPassed) return 'F';
  if (gpa >= 5.0) return 'A+';
  if (gpa >= 4.0) return 'A';
  if (gpa >= 3.5) return 'A-';
  if (gpa >= 3.0) return 'B';
  if (gpa >= 2.0) return 'C';
  if (gpa >= 1.0) return 'D';
  return 'F';
}

function getBefaqDivision(percentage: number): string {
  if (percentage >= 80) return 'মুমতায';
  if (percentage >= 65) return 'জা. জিদ্দান';
  if (percentage >= 50) return 'জায়্যিদ';
  if (percentage >= 35) return 'মাকবুল';
  return 'রাসিব';
}

function getQawmiDivision(percentage: number, isPassed: boolean): string {
  if (!isPassed) return 'রাসিব';
  if (percentage >= 80) return 'মুমতায';
  if (percentage >= 65) return 'জা. জিদ্দান';
  if (percentage >= 50) return 'জায়্যিদ';
  if (percentage >= 35) return 'মাকবুল';
  return 'রাসিব';
}

function formatCleanPct(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return rounded % 1 === 0 ? `${Math.round(rounded)}%` : `${rounded.toFixed(1)}%`;
}

type EvalMarkEntry = {
  subject_id: string;
  subject_name: string;
  marks_obtained: number;
  has_mark: boolean;
  full_marks: number;
  pass_marks: number;
  cq_marks: number | null;
  mcq_marks: number | null;
  practical_marks: number | null;
  ct_marks: number | null;
  cq_full_marks: number | null;
  mcq_full_marks: number | null;
  practical_full_marks: number | null;
  ct_full_marks: number | null;
  cq_pass_marks: number | null;
  mcq_pass_marks: number | null;
  practical_pass_marks: number | null;
  ct_pass_marks: number | null;
  is_optional: boolean;
  pair_with_id: string | null;
  sort_order: number;
};

function evaluateStudentExam(params: {
  entries: EvalMarkEntry[];
  source: 'befaq' | 'school';
  resultSystem: string;
  optTotalMode: 'include' | 'exclude' | 'bonus_above_40';
  isOptionalForStudent: (subjectId: string, fallbackIsOptional?: boolean) => boolean;
}) {
  const { entries, source, resultSystem, optTotalMode, isOptionalForStudent } = params;

  if (source === 'befaq') {
    const totalPossible = entries.reduce((sum, e) => sum + (e.full_marks > 0 ? e.full_marks : 100), 0);
    const totalObtained = entries.reduce((sum, e) => sum + (Number(e.marks_obtained) || 0), 0);
    const hasAnyMark = entries.some((e) => e.has_mark);
    const percentage = totalPossible > 0 ? roundTwo((totalObtained / totalPossible) * 100) : 0;
    const division = totalPossible > 0 ? getBefaqDivision(percentage) : 'N/A';
    const is_passed = hasAnyMark && division !== 'রাসিব';

    const subjectResults = new Map<
      string,
      { passed: boolean; gpa: number; grade: string; cq_failed: boolean; mcq_failed: boolean; practical_failed: boolean; ct_failed: boolean; is_optional: boolean }
    >();
    entries.forEach((e) => {
      const subPct = e.full_marks > 0 ? (e.marks_obtained / e.full_marks) * 100 : 0;
      const subPassed = e.marks_obtained >= e.pass_marks;
      const subDiv = subPassed ? getBefaqDivision(subPct) : 'রাসিব';
      const { gpa: gpStr } = getSubjectGradeAndPoint(subPct, subPassed);
      subjectResults.set(e.subject_id, {
        passed: subPassed,
        gpa: Number(gpStr) || 0,
        grade: subDiv,
        cq_failed: false,
        mcq_failed: false,
        practical_failed: false,
        ct_failed: false,
        is_optional: false,
      });
    });

    return {
      total_marks: roundTwo(totalObtained),
      total_full: roundTwo(totalPossible),
      percentage,
      is_passed,
      has_any_mark: hasAnyMark,
      gpaNum: percentage,
      gpa: hasAnyMark ? formatCleanPct(percentage) : '0%',
      gpa_grade: hasAnyMark ? division : '--',
      division: hasAnyMark ? division : '--',
      result_mode: 'befaq' as const,
      subjectResults,
    };
  }

  const byId = new Map<string, EvalMarkEntry>();
  entries.forEach((e) => {
    if (e.subject_id && !byId.has(e.subject_id)) byId.set(e.subject_id, e);
  });

  const processedIds = new Set<string>();
  let totalMarks = 0;
  let totalPossible = 0;
  let passStatus = true;
  let pointsSum = 0;
  let numMainSubjects = 0;
  const hasAnyMark = entries.some((e) => e.has_mark);
  const isHighSchool = resultSystem === 'high_school';
  const subjectResults = new Map<
    string,
    { passed: boolean; gpa: number; grade: string; cq_failed: boolean; mcq_failed: boolean; practical_failed: boolean; ct_failed: boolean; is_optional: boolean }
  >();

  for (const sub of entries) {
    if (processedIds.has(sub.subject_id)) continue;
    if (sub.pair_with_id && byId.has(sub.pair_with_id)) continue;

    const children = entries.filter((c) => c.pair_with_id && c.pair_with_id === sub.subject_id);

    if (children.length > 0) {
      const pairedSubjects = [sub, ...children];
      const isPairOptional =
        isOptionalForStudent(sub.subject_id, sub.is_optional) ||
        children.some((c) => isOptionalForStudent(c.subject_id, c.is_optional));
      const isOptionalEffectively =
        isPairOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');

      let combinedObtained = sub.marks_obtained;
      let combinedFull = sub.full_marks;
      let combinedFailed = false;
      for (const child of children) {
        combinedObtained += child.marks_obtained;
        combinedFull += child.full_marks;
        processedIds.add(child.subject_id);
      }

      let combinedCompFail = { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };
      if (isHighSchool) {
        combinedCompFail = getCombinedComponentFailureDetails(
          pairedSubjects,
          pairedSubjects.map((pSub) => ({
            cq: pSub.cq_marks,
            mcq: pSub.mcq_marks,
            practical: pSub.practical_marks,
            ct: pSub.ct_marks,
          }))
        );
        if (combinedCompFail.anyFailed) combinedFailed = true;
      }

      const combinedPassMark = pairedSubjects.reduce(
        (sum, pSub) => sum + resolvePassMark(pSub.pass_marks, pSub.full_marks || 100),
        0
      );
      if (combinedObtained < combinedPassMark) combinedFailed = true;

      const pct = combinedFull > 0 ? (combinedObtained / combinedFull) * 100 : 0;
      const combinedGradeInfo = getSubjectGradeAndPoint(pct, !combinedFailed);
      const gp = parseFloat(combinedGradeInfo.gpa) || 0;

      if (!isOptionalEffectively && combinedFailed) passStatus = false;

      if (!isOptionalEffectively || optTotalMode === 'include') {
        totalMarks += combinedObtained;
        totalPossible += combinedFull;
      } else if (optTotalMode === 'bonus_above_40') {
        totalMarks += getOptionalBonusMarks(combinedObtained, combinedFull);
      }

      if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
        if (!isPairOptional) {
          pointsSum += gp;
          numMainSubjects += 1;
        } else if (gp > 2) {
          pointsSum += gp - 2;
        }
      } else {
        pointsSum += gp;
        numMainSubjects += 1;
      }

      pairedSubjects.forEach((pSub) => {
        subjectResults.set(pSub.subject_id, {
          passed: !combinedFailed,
          gpa: gp,
          grade: combinedGradeInfo.grade,
          cq_failed: combinedCompFail.cqFailed,
          mcq_failed: combinedCompFail.mcqFailed,
          practical_failed: combinedCompFail.practicalFailed,
          ct_failed: Boolean(combinedCompFail.ctFailed),
          is_optional: isOptionalEffectively,
        });
      });

      processedIds.add(sub.subject_id);
    } else {
      const score = sub.marks_obtained;
      const full = sub.full_marks;
      const pass = sub.pass_marks;
      let failed = score < pass;
      let compFail = { cqFailed: false, mcqFailed: false, practicalFailed: false, ctFailed: false, anyFailed: false };

      if (isHighSchool) {
        compFail = getHighSchoolComponentFailureDetails(sub, {
          cq: sub.cq_marks,
          mcq: sub.mcq_marks,
          practical: sub.practical_marks,
          ct: sub.ct_marks,
        });
        if (
          compFail.anyFailed ||
          hasHighSchoolComponentFailure(sub, {
            cq: sub.cq_marks,
            mcq: sub.mcq_marks,
            practical: sub.practical_marks,
            ct: sub.ct_marks,
          })
        ) {
          failed = true;
        }
      }

      const isOptionalEffectively =
        isOptionalForStudent(sub.subject_id, sub.is_optional) &&
        (resultSystem === 'grading_optional' || resultSystem === 'high_school');

      if (!isOptionalEffectively && failed) passStatus = false;

      const pct = full > 0 ? (score / full) * 100 : 0;
      const gradeInfo = getSubjectGradeAndPoint(pct, !failed);
      const gp = parseFloat(gradeInfo.gpa) || 0;

      if (!isOptionalEffectively || optTotalMode === 'include') {
        totalMarks += score;
        totalPossible += full;
      } else if (optTotalMode === 'bonus_above_40') {
        totalMarks += getOptionalBonusMarks(score, full);
      }

      if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
        if (!isOptionalEffectively) {
          pointsSum += gp;
          numMainSubjects += 1;
        } else if (gp > 2) {
          pointsSum += gp - 2;
        }
      } else {
        pointsSum += gp;
        numMainSubjects += 1;
      }

      subjectResults.set(sub.subject_id, {
        passed: !failed,
        gpa: gp,
        grade: resultSystem === 'division' ? getQawmiDivision(pct, !failed) : gradeInfo.grade,
        cq_failed: compFail.cqFailed,
        mcq_failed: compFail.mcqFailed,
        practical_failed: compFail.practicalFailed,
        ct_failed: Boolean(compFail.ctFailed),
        is_optional: isOptionalEffectively,
      });

      processedIds.add(sub.subject_id);
    }
  }

  if (entries.length === 0) passStatus = totalMarks > 0;

  const total_marks = roundTwo(totalMarks);
  const total_full = roundTwo(totalPossible);
  const percentage = total_full > 0 ? roundTwo((total_marks / total_full) * 100) : 0;
  const is_passed = hasAnyMark && passStatus;

  let gpaNum = 0;
  if (is_passed && numMainSubjects > 0) {
    gpaNum = Math.min(5.0, roundTwo(pointsSum / numMainSubjects));
  }

  const isDivisionMode = resultSystem === 'division';
  const division = getQawmiDivision(percentage, is_passed);
  const overallGrade = isDivisionMode ? division : getOverallGradeFromGpa(gpaNum, is_passed);

  return {
    total_marks,
    total_full,
    percentage,
    is_passed,
    has_any_mark: hasAnyMark,
    gpaNum,
    gpa: isDivisionMode ? formatCleanPct(percentage) : (is_passed ? gpaNum.toFixed(2) : '0.00'),
    gpa_grade: overallGrade,
    division,
    result_mode: (isDivisionMode ? 'division' : 'grading') as 'division' | 'grading',
    subjectResults,
  };
}

function toEnDigits(str: string): string {
  const bn = ['০','১','২','৩','৪','৫','৬','৭','৮','৯'];
  return String(str || '').replace(/[০-৯]/g, d => String(bn.indexOf(d)));
}

const toBnDigits = (str: string) =>
  String(str || '').replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);

function sanitizeOrFilterValue(val: string): string {
  return String(val || '').replace(/[,()*\\"]/g, '').trim();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_FEEDBACK_CATEGORIES = new Set(['complaint', 'suggestion', 'leave_note', 'other']);

function sanitizeFeedbackText(value: any, maxLen: number, allowNewlines = false): string {
  const raw = String(value ?? '');
  const stripped = allowNewlines
    ? raw.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    : raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  return stripped.trim().slice(0, maxLen);
}

function phonesMatch(inputPhone: string, phone1?: string | null, phone2?: string | null): boolean {
  const cleanInput = toEnDigits(inputPhone).replace(/\D/g, '');
  if (!cleanInput || cleanInput.length < 6) return false;
  const last10Input = cleanInput.length >= 10 ? cleanInput.slice(-10) : '';

  for (const candidate of [phone1, phone2]) {
    if (!candidate) continue;
    const cleanCand = toEnDigits(candidate).replace(/\D/g, '');
    if (!cleanCand) continue;
    if (cleanCand === cleanInput) return true;
    if (last10Input && cleanCand.length >= 10 && cleanCand.slice(-10) === last10Input) return true;
  }
  return false;
}

function parseMessagePayload(raw: any): Record<string, any> {
  if (!raw) return {};
  let current = raw;
  for (let i = 0; i < 3; i++) {
    if (typeof current === 'string') {
      const trimmed = current.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          current = JSON.parse(trimmed);
        } catch {
          return { desc: raw };
        }
      } else {
        return { desc: raw };
      }
    } else {
      break;
    }
  }
  return current && typeof current === 'object' ? current : { desc: String(raw) };
}

function isFeedbackRecord(row: any, parsed?: Record<string, any>): boolean {
  const cls = String(row?.class_name || '').trim();
  const targetCls = String(row?.target_class || '').trim();
  return (
    cls === '__PARENT_FEEDBACK__' ||
    targetCls === '__PARENT_FEEDBACK__' ||
    cls === '__PUBLIC_PAYMENT__' ||
    targetCls === '__PUBLIC_PAYMENT__' ||
    parsed?.type === 'parent_feedback' ||
    parsed?.type === 'public_payment_notice'
  );
}

export default async function handler(req, res) {
  applyStrictCors(req, res, 'GET,POST,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  let pathname = url.pathname;
  if (pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  
  let action = url.searchParams.get('action') || (req.query?.action as string);
  
  if (!action) {
    const parts = pathname.split('/');
    action = parts.pop();
    if (action === 'parents' || action === 'parents.ts' || !action) {
      action = 'data';
    }
  }

  console.log(`Parents API: ${req.method} ${pathname} (action: ${action})`);

  const clientIp = getClientIp(req);
  const rawParentToken = extractParentTokenFromReq(req);
  const verifiedParentToken = rawParentToken ? verifyParentToken(rawParentToken) : null;

  try {
    if (action === 'logout') {
      clearParentSessionCookie(res);
      return res.status(200).json({ success: true });
    }
    
    if (req.body && typeof req.body === 'string' && req.body.trim().startsWith('{')) {
      try { req.body = JSON.parse(req.body); } catch (e) {}
    }
    
    const body = req.body || {};

    if (action === 'mark_notifications_read' || action === 'mark_read') {
      const { notification_ids, guardian_phone, student_id } = body;

      if (verifiedParentToken) {
        const tokRl = checkSlidingRateLimit(`parent_tok_rl:${verifiedParentToken.phone}:${clientIp}`, PARENT_AUTH_MAX_REQ_PER_MIN, PARENT_AUTH_WINDOW_MS);
        if (!tokRl.allowed) {
          return res.status(429).json({ error: PARENT_RATE_LIMIT_BANGLA_MSG });
        }
        if (student_id && !verifiedParentToken.student_ids.includes(String(student_id).trim())) {
          return res.status(403).json({ error: 'অননুমোদিত অনুরোধ।' });
        }
        if (guardian_phone && !phonesEquivalent(String(guardian_phone), verifiedParentToken.phone)) {
          return res.status(403).json({ error: 'অননুমোদিত অনুরোধ।' });
        }
      } else {
        const legacyRl = checkSlidingRateLimit(`parent_legacy_ip:${clientIp}`, PARENT_LEGACY_MAX_REQ_PER_IP, PARENT_LEGACY_WINDOW_MS);
        if (!legacyRl.allowed) {
          return res.status(401).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_EXPIRED' });
        }
      }

      try {
        if (Array.isArray(notification_ids) && notification_ids.length > 0) {
          let q = supabase
            .from('app_notifications')
            .update({ is_read: true })
            .in('id', notification_ids);
          if (verifiedParentToken) {
            const scopeConds = verifiedParentToken.student_ids
              .filter((id) => UUID_REGEX.test(id))
              .map((id) => `student_id.eq.${id}`);
            const last10 = verifiedParentToken.phone.slice(-10);
            if (last10.length >= 10) scopeConds.push(`guardian_phone.ilike.%${last10}`);
            if (scopeConds.length > 0) q = q.or(scopeConds.join(','));
          } else if (student_id && UUID_REGEX.test(String(student_id).trim())) {
            q = q.eq('student_id', String(student_id).trim());
          } else if (guardian_phone) {
            q = q.eq('guardian_phone', String(guardian_phone).trim());
          } else {
            return res.status(401).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_EXPIRED' });
          }
          await q;
        } else if (guardian_phone || student_id) {
          let q = supabase.from('app_notifications').update({ is_read: true }).eq('is_read', false);
          if (student_id) q = q.eq('student_id', student_id);
          else if (guardian_phone) q = q.eq('guardian_phone', guardian_phone);
          await q;
        }
        return res.status(200).json({ success: true });
      } catch (markErr: any) {
        return res.status(500).json({ error: 'বিজ্ঞপ্তি আপডেট করতে সমস্যা হয়েছে।' });
      }
    }

    if (action === 'submit_feedback') {
      if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
      }

      const reqStudentId = String(body.student_id || '').trim();
      const reqInstitutionId = String(body.institution_id || '').trim();
      const rawGuardianPhone = toEnDigits(String(body.guardian_phone || body.phone || '').trim());
      const reqCategory = String(body.category || '').trim().toLowerCase();
      const cleanSubject = sanitizeFeedbackText(body.subject, 140, false);
      const cleanDetails = sanitizeFeedbackText(body.details, 1500, true);
      const isAnonymous = Boolean(body.is_anonymous);

      if (verifiedParentToken) {
        const tokRl = checkSlidingRateLimit(`parent_tok_rl:${verifiedParentToken.phone}:${clientIp}`, PARENT_AUTH_MAX_REQ_PER_MIN, PARENT_AUTH_WINDOW_MS);
        if (!tokRl.allowed) {
          return res.status(429).json({ error: PARENT_RATE_LIMIT_BANGLA_MSG });
        }
        if (reqStudentId && !verifiedParentToken.student_ids.includes(reqStudentId)) {
          return res.status(403).json({ error: 'অননুমোদিত অনুরোধ।' });
        }
        if (rawGuardianPhone && !phonesEquivalent(rawGuardianPhone, verifiedParentToken.phone)) {
          return res.status(403).json({ error: 'অননুমোদিত অনুরোধ।' });
        }
      } else {
        const legacyRl = checkSlidingRateLimit(`parent_legacy_ip:${clientIp}`, PARENT_LEGACY_MAX_REQ_PER_IP, PARENT_LEGACY_WINDOW_MS);
        if (!legacyRl.allowed) {
          return res.status(401).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_EXPIRED' });
        }
      }

      if (!UUID_REGEX.test(reqStudentId) || !UUID_REGEX.test(reqInstitutionId)) {
        return res.status(400).json({ error: 'শিক্ষার্থী বা প্রতিষ্ঠানের আইডি সঠিক নয়।' });
      }
      if (!rawGuardianPhone) {
        return res.status(400).json({ error: 'অভিভাবকের মোবাইল নম্বর প্রয়োজন।' });
      }
      if (!VALID_FEEDBACK_CATEGORIES.has(reqCategory)) {
        return res.status(400).json({ error: 'সঠিক ধরন (অভিযোগ / পরামর্শ / অন্যান্য) নির্বাচন করুন।' });
      }
      if (cleanSubject.length < 2) {
        return res.status(400).json({ error: 'অনুগ্রহ করে সংক্ষিপ্ত বিষয় লিখুন।' });
      }
      if (cleanDetails.length < 3) {
        return res.status(400).json({ error: 'অনুগ্রহ করে বিস্তারিত বার্তা লিখুন।' });
      }

      const { data: verifiedStudent, error: verifyErr } = await supabase
        .from('students')
        .select('id, student_name, roll, class_id, guardian_phone, guardian_phone_2, guardian_name, is_active, institution_id, classes(id, class_name), institutions(id, is_active, config_json)')
        .eq('id', reqStudentId)
        .eq('institution_id', reqInstitutionId)
        .maybeSingle();

      if (verifyErr || !verifiedStudent) {
        return res.status(404).json({ error: 'শিক্ষার্থীর তথ্য পাওয়া যায়নি।' });
      }
      if ((verifiedStudent as any).is_active === false) {
        return res.status(403).json({ error: 'শিক্ষার্থীর একাউন্ট সক্রিয় নয়।' });
      }
      const instObj = Array.isArray((verifiedStudent as any).institutions)
        ? (verifiedStudent as any).institutions[0]
        : (verifiedStudent as any).institutions;
      if (instObj?.is_active === false) {
        return res.status(403).json({ error: 'প্রতিষ্ঠানের অ্যাক্সেস সক্রিয় নয়।' });
      }
      let instCfg: any = instObj?.config_json || {};
      if (typeof instCfg === 'string') {
        try { instCfg = JSON.parse(instCfg); } catch { instCfg = {}; }
      }
      if (instCfg?.modules?.parent_portal !== true) {
        return res.status(403).json({ error: 'এই প্রতিষ্ঠানের জন্য প্যারেন্ট পোর্টাল বন্ধ রয়েছে।' });
      }

      if (!phonesMatch(rawGuardianPhone, (verifiedStudent as any).guardian_phone, (verifiedStudent as any).guardian_phone_2)) {
        return res.status(403).json({ error: 'অভিভাবকের মোবাইল নম্বর শিক্ষার্থীর রেকর্ডের সাথে মেলেনি।' });
      }

      const classObj = Array.isArray((verifiedStudent as any).classes)
        ? (verifiedStudent as any).classes[0]
        : (verifiedStudent as any).classes;

      const createdAt = new Date().toISOString();
      const feedbackPayload = {
        type: 'parent_feedback',
        student_id: (verifiedStudent as any).id,
        student_name: (verifiedStudent as any).student_name || '',
        roll: (verifiedStudent as any).roll ?? '',
        class_name: classObj?.class_name || '',
        guardian_name: (verifiedStudent as any).guardian_name || '',
        guardian_phone: (verifiedStudent as any).guardian_phone || rawGuardianPhone,
        category: reqCategory,
        subject: cleanSubject,
        details: cleanDetails,
        is_anonymous: isAnonymous,
        status: 'pending',
        admin_reply: '',
        replied_at: null,
        created_at: createdAt,
      };

      const baseRow = {
        institution_id: reqInstitutionId,
        class_name: '__PARENT_FEEDBACK__',
        title: cleanSubject,
        message: JSON.stringify(feedbackPayload),
        sender_name: isAnonymous
          ? 'গোপন অভিভাবক'
          : ((verifiedStudent as any).guardian_name || (verifiedStudent as any).student_name || 'অভিভাবক'),
        created_at: createdAt,
      };

      const { data: insertedRow, error: insertErr } = await supabase
        .from('messages')
        .insert(baseRow)
        .select('*')
        .single();

      if (insertErr || !insertedRow) {
        console.error('Error saving parent feedback:', insertErr);
        return res.status(500).json({ error: 'বার্তাটি সংরক্ষণ করতে সমস্যা হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।' });
      }

      return res.status(200).json({
        success: true,
        feedback: {
          id: insertedRow.id,
          ...feedbackPayload,
          created_at: feedbackPayload.created_at || insertedRow.created_at,
        }
      });
    }

    const { phone, reg_no, student_id } = body;
    const rawPhone = String(phone || req.query.phone || url.searchParams.get('phone') || '').trim();
    const rawRegNo = String(reg_no || req.query.reg_no || url.searchParams.get('reg_no') || '').trim();
    const qPhone = toEnDigits(rawPhone || (action === 'data' && verifiedParentToken ? verifiedParentToken.phone : ''));
    const qRegNo = toEnDigits(rawRegNo);
    const qStudentId = String(
      student_id ||
      req.query.student_id ||
      url.searchParams.get('student_id') ||
      (action === 'data' && !rawRegNo && verifiedParentToken?.student_ids?.[0] ? verifiedParentToken.student_ids[0] : '')
    ).trim();

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validStudentId = UUID_RE.test(qStudentId) ? qStudentId : '';

    if (action === 'login') {
      const loginRl = checkSlidingRateLimit(
        `parent_login_fail_ip:${clientIp}`,
        PARENT_LOGIN_MAX_FAILS_PER_IP,
        PARENT_LOGIN_FAIL_WINDOW_MS,
        false
      );
      if (!loginRl.allowed) {
        return res.status(429).json({ error: PARENT_RATE_LIMIT_BANGLA_MSG });
      }
    } else if (action === 'data') {
      if (verifiedParentToken) {
        const tokRl = checkSlidingRateLimit(
          `parent_tok_rl:${verifiedParentToken.phone}:${clientIp}`,
          PARENT_AUTH_MAX_REQ_PER_MIN,
          PARENT_AUTH_WINDOW_MS
        );
        if (!tokRl.allowed) {
          return res.status(429).json({ error: PARENT_RATE_LIMIT_BANGLA_MSG });
        }
        if (rawPhone && !phonesEquivalent(qPhone, verifiedParentToken.phone)) {
          return res.status(403).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_MISMATCH' });
        }
        if (validStudentId && !verifiedParentToken.student_ids.includes(validStudentId)) {
          return res.status(403).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_MISMATCH' });
        }
      } else {
        // Graceful migration window for already-logged-in parents without a token yet
        const legacyRl = checkSlidingRateLimit(
          `parent_legacy_ip:${clientIp}`,
          PARENT_LEGACY_MAX_REQ_PER_IP,
          PARENT_LEGACY_WINDOW_MS
        );
        if (!legacyRl.allowed) {
          return res.status(401).json({ error: PARENT_RELOGIN_BANGLA_MSG, code: 'SESSION_EXPIRED' });
        }
      }
    }

    if (!qPhone || (!qRegNo && !validStudentId)) {
      console.warn('Parents API: Missing or invalid credentials', { hasPhone: Boolean(qPhone), hasRegNo: Boolean(qRegNo), hasStudentId: Boolean(validStudentId) });
      return res.status(400).json({ error: 'Phone and Registration Number or valid Student ID are required' });
    }

    console.log(`Parents API: Looking up student (action: ${action})`);

    // Lookup student by student_id or credentials (registration_number, roll, or PIN)
    let student: any = null;

    const qPhoneEn = toEnDigits(qPhone);
    const qPhoneBn = toBnDigits(qPhoneEn);
    const cleanPhone = qPhoneEn.replace(/\D/g, '');
    const last10En = cleanPhone.slice(-10);
    const last10Bn = toBnDigits(last10En);
    const regVariants = Array.from(new Set([qRegNo, toBnDigits(qRegNo)].filter(Boolean)));

    const safePhoneEn = sanitizeOrFilterValue(qPhoneEn);
    const safePhoneBn = sanitizeOrFilterValue(qPhoneBn);
    const phoneFilter = Array.from(
      new Set(
        [
          safePhoneEn ? `guardian_phone.eq.${safePhoneEn}` : null,
          safePhoneEn ? `guardian_phone_2.eq.${safePhoneEn}` : null,
          safePhoneBn ? `guardian_phone.eq.${safePhoneBn}` : null,
          safePhoneBn ? `guardian_phone_2.eq.${safePhoneBn}` : null,
          last10En ? `guardian_phone.ilike.%${last10En}` : null,
          last10En ? `guardian_phone_2.ilike.%${last10En}` : null,
          last10Bn ? `guardian_phone.ilike.%${last10Bn}` : null,
          last10Bn ? `guardian_phone_2.ilike.%${last10Bn}` : null,
        ].filter(Boolean) as string[]
      )
    ).join(',');

    // Primary query: match guardian phone (EN/BN exact + last10) and reg_no variants or student ID
    const exactPhoneFilter = Array.from(
      new Set(
        [
          safePhoneEn ? `guardian_phone.eq.${safePhoneEn}` : null,
          safePhoneEn ? `guardian_phone_2.eq.${safePhoneEn}` : null,
          safePhoneBn ? `guardian_phone.eq.${safePhoneBn}` : null,
          safePhoneBn ? `guardian_phone_2.eq.${safePhoneBn}` : null,
        ].filter(Boolean) as string[]
      )
    ).join(',');

    if (exactPhoneFilter) {
      let primaryQuery = supabase
        .from('students')
        .select('*, institutions(*), classes(*)')
        .or(exactPhoneFilter);
      primaryQuery = qRegNo
        ? primaryQuery.in('registration_number', regVariants)
        : primaryQuery.eq('id', validStudentId);

      const { data: students, error: studentError } = await primaryQuery;

      if (studentError) {
        console.warn('Parents API: student query error:', studentError);
      }

      if (students && students.length > 0) {
        student = students[0];
      }
    }

    if (!student && qPhone && phoneFilter) {
      // Fallback: match by exact or last 10 digits (both English and Bengali)
      let fallbackQuery = supabase
        .from('students')
        .select('*, institutions(*), classes(*)')
        .or(phoneFilter);
      fallbackQuery = qRegNo
        ? fallbackQuery.in('registration_number', regVariants)
        : fallbackQuery.eq('id', validStudentId);

      const { data: fallbackStudents } = await fallbackQuery;
      if (fallbackStudents && fallbackStudents.length > 0) {
        student = fallbackStudents[0];
      }
    }

    // Additional fallback: match by roll number or admission number (EN/BN) if reg_no was not found
    if (!student && qPhone && qRegNo && phoneFilter) {
      const rollNum = parseInt(qRegNo, 10);
      const admOrParts = Array.from(
        new Set(
          [
            !isNaN(rollNum) ? `roll.eq.${rollNum}` : null,
            ...regVariants.map((rv) => {
              const safeRv = sanitizeOrFilterValue(rv);
              return safeRv ? `admission_number.eq.${safeRv}` : null;
            }),
          ].filter(Boolean) as string[]
        )
      );

      if (admOrParts.length > 0) {
        const { data: rollStudents } = await supabase
          .from('students')
          .select('*, institutions(*), classes(*)')
          .or(phoneFilter)
          .or(admOrParts.join(','))
          .limit(5);
        if (rollStudents && rollStudents.length > 0) {
          student = rollStudents[0];
        }
      }

      // If entered 4-digit PIN is last 4 digits of phone
      if (!student && cleanPhone.slice(-4) === qRegNo) {
        const { data: pinStudents } = await supabase
          .from('students')
          .select('*, institutions(*), classes(*)')
          .or(phoneFilter)
          .limit(5);
        if (pinStudents && pinStudents.length > 0) {
          student = pinStudents[0];
        }
      }
    }

    if (!student) {
      if (action === 'login') {
        const failRl = checkSlidingRateLimit(
          `parent_login_fail_ip:${clientIp}`,
          PARENT_LOGIN_MAX_FAILS_PER_IP,
          PARENT_LOGIN_FAIL_WINDOW_MS,
          true
        );
        if (!failRl.allowed) {
          return res.status(429).json({ error: PARENT_RATE_LIMIT_BANGLA_MSG });
        }
      }
      return res.status(404).json({ 
        error: 'প্রদত্ত মোবাইল নম্বর বা আইডি দিয়ে কোনো শিক্ষার্থী পাওয়া যায়নি। অনুগ্রহ করে সঠিক তথ্য দিন।' 
      });
    }

    if (action === 'login') {
      resetSlidingRateLimit(`parent_login_fail_ip:${clientIp}`);
    }

    if (student.is_active === false) {
      console.warn('Parents API: Student is deactivated');
      return res.status(401).json({ 
        error: 'আপনার শিক্ষার্থীর একাউন্টটি ইন-অ্যাক্টিভ অবস্থায় আছে। বিস্তারিত জানতে প্রতিষ্ঠানের সাথে যোগাযোগ করুন।',
        code: 'STUDENT_DEACTIVATED'
      });
    }

    if (student.institutions?.is_active === false) {
      console.warn('Parents API: Institution is deactivated');
      return res.status(401).json({ 
        error: 'আপনার প্রতিষ্ঠানটির অ্যাক্সেস বন্ধ করা হয়েছে। দয়া করে অ্যাডমিনের সাথে যোগাযোগ করুন।',
        code: 'INSTITUTION_DEACTIVATED',
        institution_phone: student.institutions?.phone || '+8801629780297'
      });
    }

    let config: any = student.institutions?.config_json || {};
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const modules = config.modules || {};
    
    if (modules.parent_portal !== true) {
      console.warn('Parents API: Parent portal deactivated for this institution');
      const instPhone = student.institutions?.phone || '';
      return res.status(400).json({ 
        error: `এই প্রতিষ্ঠানের জন্য প্যারেন্ট পোর্টাল বন্ধ রয়েছে।${instPhone ? ` বিস্তারিত জানতে প্রতিষ্ঠানের সাথে যোগাযোগ করুন: ${instPhone}` : ''}`,
        code: 'PORTAL_DEACTIVATED',
        institution_phone: instPhone
      });
    }

    console.log(`Parents API: Found student ${student.student_name} (${student.id})`);

    if (action === 'login' || action === 'data') {
      // Fetch everything for this student
      const studentId = student.id;

      // 1. Attendance
      const { data: attendance } = await supabase
        .from('attendance')
        .select('*')
        .eq('student_id', studentId)
        .order('date', { ascending: false });

      // 2. Fees
      const { data: fees } = await supabase
        .from('fees')
        .select('*')
        .eq('student_id', studentId)
        .order('month', { ascending: false });

      // 2.1 Fee Structures & Settings (New for correct calculations)
      let feeStructuresQuery = supabase
        .from('fee_structures')
        .select('*')
        .eq('institution_id', student.institution_id);

      if (student.class_id) {
        feeStructuresQuery = feeStructuresQuery.or(`class_id.eq.${student.class_id},class_id.is.null`);
      } else {
        feeStructuresQuery = feeStructuresQuery.is('class_id', null);
      }

      const { data: feeStructures } = await feeStructuresQuery;

      const { data: studentFeeSettings } = await supabase
        .from('student_fee_settings')
        .select('*')
        .eq('student_id', studentId);

      // 3. Exam Results (Fetch and merge BOTH Befaq and standard exam_marks with exact Institution calculation rules)
      type NormalizedResultRow = {
        source: 'befaq' | 'school';
        exam_id: string;
        subject_id: string;
        marks_obtained: number;
        cq_marks: number | null;
        mcq_marks: number | null;
        practical_marks: number | null;
        ct_marks: number | null;
        examRecord: any;
        subjectRecord: any;
      };

      const mergedResultRows: NormalizedResultRow[] = [];
      let befaqSubjectsAll: any[] = [];
      let schoolSubjectsAll: any[] = [];
      const befaqClassPeerMarks = new Map<string, Map<string, Map<string, any>>>();
      const schoolClassPeerMarks = new Map<string, Map<string, Map<string, any>>>();

      // Fetch class peers once (id + roll + academic_year_id for accurate tie-breaking & rank matching)
      let classStudentsList: Array<{ id: string; roll: any; academic_year_id?: string | null }> = [];
      let classStudentIds: string[] = [];
      const classStudentRollMap = new Map<string, number>();
      if (student.class_id) {
        const { data: studentsInClass } = await supabase
          .from('students')
          .select('id, roll, academic_year_id')
          .eq('class_id', student.class_id)
          .eq('institution_id', student.institution_id);
        classStudentsList = Array.isArray(studentsInClass) ? studentsInClass : [];
        classStudentIds = classStudentsList.map((s) => s.id);
        classStudentsList.forEach((s) => {
          classStudentRollMap.set(s.id, parseInt(String(s.roll ?? '0'), 10) || 0);
        });
      }

      // 3A. Fetch Befaq results (befaq_results, with safe fallback to befaq_exam_marks if table exists)
      let befaqRows: any[] = [];
      let befaqMarksTable: 'befaq_results' | 'befaq_exam_marks' = 'befaq_results';
      try {
        const { data: befaqData, error: befaqErr } = await supabase
          .from('befaq_results')
          .select('*, befaq_exams(exam_name, exam_year, created_at, is_published, institution_id, marhala_id, academic_year_id), befaq_subjects(subject_name, total_marks, passing_marks)')
          .eq('student_id', studentId);
        if (!befaqErr && Array.isArray(befaqData) && befaqData.length > 0) {
          befaqRows = befaqData;
          befaqMarksTable = 'befaq_results';
        } else {
          const { data: altBefaqData, error: altBefaqErr } = await supabase
            .from('befaq_exam_marks')
            .select('*, befaq_exams(exam_name, exam_year, created_at, is_published, institution_id, marhala_id, academic_year_id), befaq_subjects(subject_name, total_marks, passing_marks)')
            .eq('student_id', studentId);
          if (!altBefaqErr && Array.isArray(altBefaqData) && altBefaqData.length > 0) {
            befaqRows = altBefaqData;
            befaqMarksTable = 'befaq_exam_marks';
          }
        }
      } catch (befaqFetchErr) {
        console.warn('Parents API: optional befaq marks lookup skipped:', befaqFetchErr);
      }

      befaqRows.forEach(r => {
        const examRec = Array.isArray(r.befaq_exams) ? r.befaq_exams[0] : r.befaq_exams;
        const subRec = Array.isArray(r.befaq_subjects) ? r.befaq_subjects[0] : r.befaq_subjects;
        if (examRec && (!examRec.institution_id || examRec.institution_id === student.institution_id)) {
          mergedResultRows.push({
            source: 'befaq',
            exam_id: r.exam_id,
            subject_id: r.subject_id,
            marks_obtained: Number(r.marks_obtained) || 0,
            cq_marks: null,
            mcq_marks: null,
            practical_marks: null,
            ct_marks: null,
            examRecord: examRec,
            subjectRecord: subRec,
          });
        }
      });

      const befaqExamIds = Array.from(new Set(befaqRows.map(r => r.exam_id).filter(Boolean)));
      if (befaqExamIds.length > 0) {
        try {
          const { data: subjects } = await supabase
            .from('befaq_subjects')
            .select('*')
            .in('exam_id', befaqExamIds);
          befaqSubjectsAll = subjects || [];

          if (classStudentIds.length > 0) {
            const { data: classMarks } = await supabase
              .from(befaqMarksTable)
              .select('student_id, exam_id, subject_id, marks_obtained')
              .in('exam_id', befaqExamIds)
              .in('student_id', classStudentIds);

            classMarks?.forEach((m: any) => {
              if (!befaqClassPeerMarks.has(m.exam_id)) {
                befaqClassPeerMarks.set(m.exam_id, new Map());
              }
              const byStudent = befaqClassPeerMarks.get(m.exam_id)!;
              if (!byStudent.has(m.student_id)) {
                byStudent.set(m.student_id, new Map());
              }
              byStudent.get(m.student_id)!.set(m.subject_id, m);
            });
          }
        } catch (befaqMetaErr) {
          console.warn('Parents API: befaq subjects/ranks fetch error:', befaqMetaErr);
        }
      }

      // 3B. Always also fetch standard exam_marks (exams + exam_subjects with full optional/paired/component fields)
      let schoolRows: any[] = [];
      try {
        let schoolRes: any = await supabase
          .from('exam_marks')
          .select('*, exams(exam_name, exam_date, created_at, is_published, institution_id, class_id, academic_year_id), exam_subjects(id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, ct_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, ct_pass_marks, is_optional, pair_with_id, sort_order)')
          .eq('student_id', studentId);
        if (schoolRes.error && isMissingColErr(schoolRes.error)) {
          schoolRes = await supabase
            .from('exam_marks')
            .select('*, exams(exam_name, exam_date, created_at, is_published, institution_id, class_id, academic_year_id), exam_subjects(id, subject_name, full_marks, pass_marks, cq_full_marks, mcq_full_marks, practical_full_marks, cq_pass_marks, mcq_pass_marks, practical_pass_marks, is_optional, pair_with_id, sort_order)')
            .eq('student_id', studentId);
        }
        if (schoolRes.error && isMissingColErr(schoolRes.error)) {
          schoolRes = await supabase
            .from('exam_marks')
            .select('*, exams(exam_name, exam_date, is_published, institution_id, class_id), exam_subjects(id, subject_name, full_marks, pass_marks, is_optional, pair_with_id)')
            .eq('student_id', studentId);
        }
        if (schoolRes.error && isMissingColErr(schoolRes.error)) {
          schoolRes = await supabase
            .from('exam_marks')
            .select('*, exams(exam_name, exam_date, is_published, institution_id), exam_subjects(subject_name, full_marks, pass_marks)')
            .eq('student_id', studentId);
        }
        if (!schoolRes.error && Array.isArray(schoolRes.data)) {
          schoolRows = schoolRes.data;
        }
      } catch (schoolFetchErr) {
        console.warn('Parents API: exam_marks lookup error:', schoolFetchErr);
      }

      schoolRows.forEach(r => {
        const examRec = Array.isArray(r.exams) ? r.exams[0] : r.exams;
        const subRec = Array.isArray(r.exam_subjects) ? r.exam_subjects[0] : r.exam_subjects;
        if (examRec && (!examRec.institution_id || examRec.institution_id === student.institution_id)) {
          mergedResultRows.push({
            source: 'school',
            exam_id: r.exam_id,
            subject_id: r.subject_id,
            marks_obtained: Number(r.marks_obtained) || 0,
            cq_marks: parseNullableNum(r.cq_marks),
            mcq_marks: parseNullableNum(r.mcq_marks),
            practical_marks: parseNullableNum(r.practical_marks),
            ct_marks: parseNullableNum(r.ct_marks),
            examRecord: examRec,
            subjectRecord: subRec,
          });
        }
      });

      const schoolExamIds = Array.from(new Set(schoolRows.map(r => r.exam_id).filter(Boolean)));
      if (schoolExamIds.length > 0) {
        try {
          const { data: subjects } = await supabase
            .from('exam_subjects')
            .select('*')
            .in('exam_id', schoolExamIds);
          schoolSubjectsAll = subjects || [];

          if (classStudentIds.length > 0) {
            let classMarksRes: any = await supabase
              .from('exam_marks')
              .select('student_id, exam_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks, ct_marks')
              .in('exam_id', schoolExamIds)
              .in('student_id', classStudentIds);
            if (classMarksRes.error && isMissingColErr(classMarksRes.error)) {
              classMarksRes = await supabase
                .from('exam_marks')
                .select('student_id, exam_id, subject_id, marks_obtained, cq_marks, mcq_marks, practical_marks')
                .in('exam_id', schoolExamIds)
                .in('student_id', classStudentIds);
            }
            if (classMarksRes.error && isMissingColErr(classMarksRes.error)) {
              classMarksRes = await supabase
                .from('exam_marks')
                .select('student_id, exam_id, subject_id, marks_obtained')
                .in('exam_id', schoolExamIds)
                .in('student_id', classStudentIds);
            }

            (classMarksRes.data || []).forEach((m: any) => {
              if (!schoolClassPeerMarks.has(m.exam_id)) {
                schoolClassPeerMarks.set(m.exam_id, new Map());
              }
              const byStudent = schoolClassPeerMarks.get(m.exam_id)!;
              if (!byStudent.has(m.student_id)) {
                byStudent.set(m.student_id, new Map());
              }
              byStudent.get(m.student_id)!.set(m.subject_id, m);
            });
          }
        } catch (schoolMetaErr) {
          console.warn('Parents API: school subjects/ranks fetch error:', schoolMetaErr);
        }
      }

      // 4. Notices & Diaries (Filtered by student's class or all classes, strictly excluding private parent feedback, public payment notices, and chat messages)
      const { data: rawNotices } = await supabase
        .from('messages')
        .select('*')
        .eq('institution_id', student.institution_id)
        .is('conversation_id', null)
        .or('class_name.is.null,and(class_name.neq.__PARENT_FEEDBACK__,class_name.neq.__PUBLIC_PAYMENT__)')
        .order('created_at', { ascending: false })
        .limit(150);

      const studentClassName = (student.classes?.class_name || student.class_name || student.class || '').trim().toLowerCase();
      const studentClassId = String(student.class_id || student.classes?.id || '').trim().toLowerCase();

      const isForStudentClass = (targetClass: string | null | undefined): boolean => {
        if (!targetClass) return true;
        const norm = targetClass.trim().toLowerCase();
        if (
          norm === 'all' || 
          norm === 'all classes' || 
          norm === 'all_classes' || 
          norm === 'সকল' || 
          norm === 'সকল শ্রেণী' || 
          norm === 'সকল শ্রেণি' || 
          norm === 'সকলের জন্য' || 
          norm === 'সব' || 
          norm === 'সব শ্রেণি' || 
          norm === 'সব শ্রেণী' ||
          norm === 'all parents' ||
          norm === 'all students'
        ) {
          return true;
        }

        if (!studentClassName && !studentClassId) return true;

        if (studentClassName && norm === studentClassName) return true;
        if (studentClassId && (norm === studentClassId || norm.includes(studentClassId) || studentClassId.includes(norm))) return true;

        const normBengali = (str: string) => str.replace(/শ্রেণী/g, 'শ্রেণি').replace(/[\s_-]+/g, '').toLowerCase();
        const cleanNorm = normBengali(norm);
        const cleanSName = normBengali(studentClassName || '');

        if (cleanNorm && cleanSName && (cleanNorm === cleanSName || cleanNorm.includes(cleanSName) || cleanSName.includes(cleanNorm))) return true;

        return false;
      };

      const notices = (rawNotices || []).filter(n => {
        try {
          if (isFeedbackRecord(n)) return false;

          const payload = parseMessagePayload(n.message);
          if (isFeedbackRecord(n, payload)) return false;

          if (payload && payload.status === 'draft') return false;

          const msgClass = (n.class_name || '').trim();
          const targetClassGroup = (payload?.classGroup || payload?.target_class || payload?.class || '').trim();

          // 1. Notice types (APP_NOTICE, APP_HOLIDAY, APP_PTM, APP_EVENT, APP_DIARY, all, সকলের জন্য)
          if (
            msgClass === 'APP_NOTICE' || 
            msgClass === 'APP_HOLIDAY' || 
            msgClass === 'APP_PTM' || 
            msgClass === 'APP_EVENT' ||
            msgClass === 'APP_DIARY' ||
            msgClass === 'all' || 
            msgClass === 'সকলের জন্য'
          ) {
            return isForStudentClass(targetClassGroup);
          }

                    // 2. Syllabus type (APP_SYLLABUS_...)
          if (msgClass.startsWith('APP_SYLLABUS_')) {
            const syllabusClass = msgClass.replace('APP_SYLLABUS_', '').trim();
            return isForStudentClass(syllabusClass);
          }
          if (msgClass.startsWith('APP_SUGGESTION_')) {
            const suggestionClass = msgClass.replace('APP_SUGGESTION_', '').trim();
            return isForStudentClass(suggestionClass);
          }

          // 3. Routine type (APP_ROUTINE_...)
          if (msgClass.startsWith('APP_ROUTINE_')) {
            const routineClass = msgClass.replace('APP_ROUTINE_', '').trim();
            return isForStudentClass(routineClass);
          }

          // 4. Diary / Specific class message (class_name is the target class)
          return isForStudentClass(msgClass);
        } catch (e) {
          return false;
        }
      }).slice(0, 50);

      // 4b. Private Parent Feedback & Complaint Box (Strictly isolated per verified student_id)
      let parentFeedbacks: any[] = [];
      try {
        let fbRows: any[] = [];
        const fbRes = await supabase
          .from('messages')
          .select('*')
          .eq('institution_id', student.institution_id)
          .eq('class_name', '__PARENT_FEEDBACK__')
          .order('created_at', { ascending: false })
          .limit(200);

        if (Array.isArray(fbRes.data)) {
          fbRows = fbRes.data;
        }

        parentFeedbacks = fbRows
          .map((row: any) => {
            const parsed = parseMessagePayload(row.message);
            if (parsed?.type !== 'parent_feedback') return null;
            if (String(parsed.student_id || '') !== String(student.id)) return null;
            return {
              id: row.id,
              ...parsed,
              created_at: parsed.created_at || row.created_at,
              updated_at: row.updated_at || null,
            };
          })
          .filter(Boolean)
          .sort((a: any, b: any) => {
            const tB = new Date(b.created_at || 0).getTime() || 0;
            const tA = new Date(a.created_at || 0).getTime() || 0;
            return tB - tA;
          });
      } catch (fbErr) {
        console.warn('Error fetching parent feedbacks in parents API:', fbErr);
      }

      // 5. Class Total
      const { count: classTotal } = await supabase
        .from('students')
        .select('*', { count: 'exact', head: true })
        .eq('class_id', student.class_id);

      // 6. Upcoming Events (from calendar_events + notices)
      // Only fetch future events
      const todayString = new Date().toISOString().split('T')[0];
      const { data: upcomingEvents } = await supabase
        .from('calendar_events')
        .select('*')
        .eq('institution_id', student.institution_id)
        .gte('event_date', todayString)
        .order('event_date', { ascending: true })
        .limit(10);

      // Group merged results by exam using the EXACT same Institution evaluation & ranking rules
      const examMap = new Map<string, any>();
      const optTotalMode: 'include' | 'exclude' | 'bonus_above_40' =
        config?.optional_subject_total_mode === 'exclude' ||
        config?.optional_subject_total_mode === 'bonus_above_40'
          ? config.optional_subject_total_mode
          : 'include';
      const meritRankingMode: 'total_marks_first' | 'gpa_first' | 'off' =
        config?.merit_ranking_mode === 'gpa_first' || config?.merit_ranking_mode === 'off'
          ? config.merit_ranking_mode
          : 'total_marks_first';

      mergedResultRows.forEach(r => {
        const isBefaqRow = r.source === 'befaq';
        const examRecord = r.examRecord;
        if (examRecord && examRecord.is_published !== false) {
          const examKey = `${r.source}:${r.exam_id}`;
          if (!examMap.has(examKey)) {
            examMap.set(examKey, {
              id: r.exam_id,
              _source: r.source,
              class_id: examRecord.class_id || examRecord.marhala_id || student.class_id || null,
              academic_year_id: examRecord.academic_year_id || null,
              name: examRecord.exam_name,
              date: isBefaqRow
                ? (examRecord.created_at || new Date().toISOString())
                : (examRecord.exam_date || examRecord.created_at || new Date().toISOString()),
              _studentMarkMap: new Map<string, NormalizedResultRow>(),
              marks: [],
              gpa: '0.00',
              gpa_grade: 'F',
              division: '--',
              result_mode: isBefaqRow ? 'befaq' : 'grading',
              is_passed: false,
              percentage: 0,
              total_marks: 0,
              total_full: 0,
              position: '--',
            });
          }
          examMap.get(examKey)._studentMarkMap.set(r.subject_id, r);
        }
      });

      const resolveResultSystemForExam = (source: 'befaq' | 'school', examClassId: string | null): string => {
        if (source === 'befaq') return 'befaq';
        const classEngine = examClassId ? config?.class_result_engines?.[examClassId] : undefined;
        if (classEngine === 'befaq' || classEngine === 'qawmi') return 'division';
        return config?.result_system || 'grading';
      };

      const buildEntriesForStudent = (
        source: 'befaq' | 'school',
        examSubjects: any[],
        studentMarkBySubId: Map<string, any>
      ): EvalMarkEntry[] => {
        const isBefaqExam = source === 'befaq';
        const orderedSubs = [...examSubjects].sort(
          (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)
        );
        const usedSubIds = new Set<string>();
        const entries: EvalMarkEntry[] = [];

        for (const s of orderedSubs) {
          usedSubIds.add(s.id);
          const mk = studentMarkBySubId.get(s.id);
          const full = isBefaqExam
            ? (Number(s.total_marks) > 0 ? Number(s.total_marks) : 100)
            : (Number(s.full_marks) > 0 ? Number(s.full_marks) : 100);
          const pass = resolvePassMark(isBefaqExam ? s.passing_marks : s.pass_marks, full);
          const hasMark = mk !== undefined && mk !== null && mk.marks_obtained !== undefined && mk.marks_obtained !== null && mk.marks_obtained !== '';
          entries.push({
            subject_id: s.id,
            subject_name: s.subject_name || 'অজানা বিষয়',
            marks_obtained: hasMark ? (Number(mk.marks_obtained) || 0) : 0,
            has_mark: hasMark,
            full_marks: full,
            pass_marks: pass,
            cq_marks: !isBefaqExam && mk ? parseNullableNum(mk.cq_marks) : null,
            mcq_marks: !isBefaqExam && mk ? parseNullableNum(mk.mcq_marks) : null,
            practical_marks: !isBefaqExam && mk ? parseNullableNum(mk.practical_marks) : null,
            ct_marks: !isBefaqExam && mk ? parseNullableNum(mk.ct_marks) : null,
            cq_full_marks: !isBefaqExam ? parseNullableNum(s.cq_full_marks) : null,
            mcq_full_marks: !isBefaqExam ? parseNullableNum(s.mcq_full_marks) : null,
            practical_full_marks: !isBefaqExam ? parseNullableNum(s.practical_full_marks) : null,
            ct_full_marks: !isBefaqExam ? parseNullableNum(s.ct_full_marks) : null,
            cq_pass_marks: !isBefaqExam ? parseNullableNum(s.cq_pass_marks) : null,
            mcq_pass_marks: !isBefaqExam ? parseNullableNum(s.mcq_pass_marks) : null,
            practical_pass_marks: !isBefaqExam ? parseNullableNum(s.practical_pass_marks) : null,
            ct_pass_marks: !isBefaqExam ? parseNullableNum(s.ct_pass_marks) : null,
            is_optional: !isBefaqExam ? Boolean(s.is_optional) : false,
            pair_with_id: !isBefaqExam ? (s.pair_with_id || null) : null,
            sort_order: Number(s.sort_order) || 0,
          });
        }

        // Preserve any marks whose subject record was joined on the mark row but missing from examSubjects
        studentMarkBySubId.forEach((mk, subId) => {
          if (usedSubIds.has(subId)) return;
          const subInfo = mk.subjectRecord || {};
          const full = isBefaqExam
            ? (Number(subInfo.total_marks) > 0 ? Number(subInfo.total_marks) : 100)
            : (Number(subInfo.full_marks) > 0 ? Number(subInfo.full_marks) : 100);
          const pass = resolvePassMark(isBefaqExam ? subInfo.passing_marks : subInfo.pass_marks, full);
          entries.push({
            subject_id: subId,
            subject_name: subInfo.subject_name || 'অজানা বিষয়',
            marks_obtained: Number(mk.marks_obtained) || 0,
            has_mark: true,
            full_marks: full,
            pass_marks: pass,
            cq_marks: !isBefaqExam ? parseNullableNum(mk.cq_marks) : null,
            mcq_marks: !isBefaqExam ? parseNullableNum(mk.mcq_marks) : null,
            practical_marks: !isBefaqExam ? parseNullableNum(mk.practical_marks) : null,
            ct_marks: !isBefaqExam ? parseNullableNum(mk.ct_marks) : null,
            cq_full_marks: !isBefaqExam ? parseNullableNum(subInfo.cq_full_marks) : null,
            mcq_full_marks: !isBefaqExam ? parseNullableNum(subInfo.mcq_full_marks) : null,
            practical_full_marks: !isBefaqExam ? parseNullableNum(subInfo.practical_full_marks) : null,
            ct_full_marks: !isBefaqExam ? parseNullableNum(subInfo.ct_full_marks) : null,
            cq_pass_marks: !isBefaqExam ? parseNullableNum(subInfo.cq_pass_marks) : null,
            mcq_pass_marks: !isBefaqExam ? parseNullableNum(subInfo.mcq_pass_marks) : null,
            practical_pass_marks: !isBefaqExam ? parseNullableNum(subInfo.practical_pass_marks) : null,
            ct_pass_marks: !isBefaqExam ? parseNullableNum(subInfo.ct_pass_marks) : null,
            is_optional: !isBefaqExam ? Boolean(subInfo.is_optional) : false,
            pair_with_id: !isBefaqExam ? (subInfo.pair_with_id || null) : null,
            sort_order: Number(subInfo.sort_order) || 999,
          });
        });

        return entries;
      };

      // Evaluate student results & exact class merit ranking for each exam
      examMap.forEach((exam) => {
        const source: 'befaq' | 'school' = exam._source;
        const isBefaqExam = source === 'befaq';
        const examId = exam.id;
        const examClassId = exam.class_id || student.class_id || null;
        const resultSystem = resolveResultSystemForExam(source, examClassId);
        const subjectsPool = isBefaqExam ? befaqSubjectsAll : schoolSubjectsAll;
        const peerMarksPool = isBefaqExam ? befaqClassPeerMarks : schoolClassPeerMarks;
        const examSubjects = subjectsPool.filter((s) => s.exam_id === examId);

        const getIsOptionalForPeer = (
          targetStudentId: string,
          subjectId: string,
          fallbackIsOptional?: boolean
        ): boolean => {
          if (isBefaqExam) return false;
          if (resultSystem === 'high_school') {
            const studentOptSubId =
              config?.exam_student_optional_subjects?.[examId]?.[targetStudentId] ??
              (examClassId ? config?.class_student_optional_subjects?.[examClassId]?.[targetStudentId] : undefined);
            if (studentOptSubId !== undefined) {
              return String(studentOptSubId) === String(subjectId);
            }
            return Boolean(fallbackIsOptional);
          }
          return resultSystem === 'grading_optional' ? Boolean(fallbackIsOptional) : false;
        };

        // Compute class highest per subject from peer marks
        const peerMapForExam = peerMarksPool.get(examId);
        const classHighestBySub = new Map<string, number>();
        if (peerMapForExam) {
          peerMapForExam.forEach((subMap) => {
            subMap.forEach((mRow, subId) => {
              const val = Number(mRow?.marks_obtained) || 0;
              const prev = classHighestBySub.get(subId);
              if (prev === undefined || val > prev) {
                classHighestBySub.set(subId, val);
              }
            });
          });
        }

        // Build and evaluate this student's entries
        const studentEntries = buildEntriesForStudent(source, examSubjects, exam._studentMarkMap);
        const studentEval = evaluateStudentExam({
          entries: studentEntries,
          source,
          resultSystem,
          optTotalMode,
          isOptionalForStudent: (subId, fallbackOpt) =>
            getIsOptionalForPeer(studentId, subId, fallbackOpt),
        });

        exam.marks = studentEntries.map((entry) => {
          const subRes = studentEval.subjectResults.get(entry.subject_id);
          const highestVal = classHighestBySub.get(entry.subject_id);
          return {
            subject_id: entry.subject_id,
            subject: entry.subject_name,
            obtained: entry.marks_obtained,
            full: entry.full_marks,
            pass: entry.pass_marks,
            gpa: subRes ? subRes.gpa : 0,
            grade: subRes ? subRes.grade : 'F',
            passed: subRes ? subRes.passed : entry.marks_obtained >= entry.pass_marks,
            is_optional: subRes ? subRes.is_optional : false,
            pair_with_id: entry.pair_with_id,
            cq_marks: entry.cq_marks,
            mcq_marks: entry.mcq_marks,
            practical_marks: entry.practical_marks,
            ct_marks: entry.ct_marks,
            cq_full_marks: entry.cq_full_marks,
            mcq_full_marks: entry.mcq_full_marks,
            practical_full_marks: entry.practical_full_marks,
            ct_full_marks: entry.ct_full_marks,
            cq_pass_marks: entry.cq_pass_marks,
            mcq_pass_marks: entry.mcq_pass_marks,
            practical_pass_marks: entry.practical_pass_marks,
            ct_pass_marks: entry.ct_pass_marks,
            cq_failed: subRes ? subRes.cq_failed : false,
            mcq_failed: subRes ? subRes.mcq_failed : false,
            practical_failed: subRes ? subRes.practical_failed : false,
            ct_failed: subRes ? subRes.ct_failed : false,
            class_highest: highestVal !== undefined ? highestVal : entry.marks_obtained,
          };
        });

        exam.total_marks = studentEval.total_marks;
        exam.total_full = studentEval.total_full;
        exam.percentage = studentEval.percentage;
        exam.is_passed = studentEval.is_passed;
        exam.gpa = studentEval.gpa;
        exam.gpa_grade = studentEval.gpa_grade;
        exam.division = studentEval.division;
        exam.result_mode = studentEval.result_mode;

        // Calculate Merit Position using the EXACT same ranking & tie rules as Institution Result Engine
        if (peerMapForExam && peerMapForExam.size > 0) {
          const manualAttMap = config?.exam_manual_attendance?.[examId] || {};
          const rankedPeers = Array.from(peerMapForExam.entries())
            .map(([peerId, peerSubMap]) => {
              const peerEntries = buildEntriesForStudent(source, examSubjects, peerSubMap);
              const peerEval = evaluateStudentExam({
                entries: peerEntries,
                source,
                resultSystem,
                optTotalMode,
                isOptionalForStudent: (subId, fallbackOpt) =>
                  getIsOptionalForPeer(peerId, subId, fallbackOpt),
              });
              const rawAtt = manualAttMap[peerId] ?? '0';
              const attVal = parseFloat(String(rawAtt).replace(/[^0-9.]/g, '')) || 0;
              return {
                student_id: peerId,
                has_any_mark: peerEval.has_any_mark,
                pass_status: peerEval.is_passed,
                total_marks: peerEval.total_marks,
                gpaNum: peerEval.gpaNum,
                attendance: attVal,
                roll: classStudentRollMap.get(peerId) ?? 0,
              };
            })
            .filter((p) => p.has_any_mark)
            .sort((a, b) => {
              if (a.pass_status && !b.pass_status) return -1;
              if (!a.pass_status && b.pass_status) return 1;

              if (isBefaqExam) {
                const marksDiff = b.total_marks - a.total_marks;
                if (Math.abs(marksDiff) > 0.001) return marksDiff;
                return a.roll - b.roll;
              }

              if (meritRankingMode === 'gpa_first') {
                const gpaDiff = b.gpaNum - a.gpaNum;
                if (Math.abs(gpaDiff) > 0.001) return gpaDiff;
                const marksDiff = b.total_marks - a.total_marks;
                if (Math.abs(marksDiff) > 0.001) return marksDiff;
                const attDiff = b.attendance - a.attendance;
                if (Math.abs(attDiff) > 0.001) return attDiff;
                return a.roll - b.roll;
              } else if (meritRankingMode === 'total_marks_first') {
                const marksDiff = b.total_marks - a.total_marks;
                if (Math.abs(marksDiff) > 0.001) return marksDiff;
                const gpaDiff = b.gpaNum - a.gpaNum;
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
          let foundPosition = '--';
          for (let i = 0; i < rankedPeers.length; i++) {
            const curr = rankedPeers[i];
            if (i > 0) {
              const prev = rankedPeers[i - 1];
              let isTie = false;
              if (isBefaqExam) {
                isTie =
                  prev.pass_status === curr.pass_status &&
                  Math.abs(prev.total_marks - curr.total_marks) < 0.001;
              } else if (meritRankingMode === 'gpa_first' || meritRankingMode === 'total_marks_first') {
                isTie =
                  prev.pass_status === curr.pass_status &&
                  Math.abs(prev.gpaNum - curr.gpaNum) < 0.001 &&
                  Math.abs(prev.total_marks - curr.total_marks) < 0.001 &&
                  Math.abs(prev.attendance - curr.attendance) < 0.001;
              } else {
                isTie =
                  prev.pass_status === curr.pass_status &&
                  Math.abs(prev.total_marks - curr.total_marks) < 0.001;
              }
              if (!isTie) {
                currentRank++;
              }
            }
            if (curr.student_id === studentId) {
              foundPosition = String(currentRank);
              break;
            }
          }
          exam.position = foundPosition;
        } else {
          exam.position = '--';
        }

        // Dynamic remarks based on accurate pass/fail
        exam.remarks = student.remarks || (studentEval.is_passed ? 'অভিনন্দন! চমৎকার ফলাফল।' : 'অধ্যবসায়ে মনোযোগী হও।');

        delete exam._source;
        delete exam._studentMarkMap;
      });

      const examResults = Array.from(examMap.values()).sort((a, b) => {
        const tB = new Date(b.date || 0).getTime() || 0;
        const tA = new Date(a.date || 0).getTime() || 0;
        return tB - tA;
      });

      // Lookup all children associated with this guardian phone (siblings)
      let children: any[] = [];
      try {
        const qPhoneEnSib = toEnDigits(qPhone);
        const qPhoneBnSib = toBnDigits(qPhoneEnSib);
        const cleanPhoneSib = qPhoneEnSib.replace(/\D/g, '');
        const last10Digits = cleanPhoneSib.slice(-10);
        const sPhone = toEnDigits(student.guardian_phone || '').replace(/\D/g, '').slice(-10);
        const sPhone2 = toEnDigits(student.guardian_phone_2 || '').replace(/\D/g, '').slice(-10);

        const conds = new Set<string>();
        for (const p of [qPhoneEnSib, qPhoneBnSib]) {
          const safeP = sanitizeOrFilterValue(p);
          if (safeP) {
            conds.add(`guardian_phone.eq.${safeP}`);
            conds.add(`guardian_phone_2.eq.${safeP}`);
          }
        }
        for (const tail of [last10Digits, sPhone, sPhone2]) {
          if (tail) {
            const tailBn = toBnDigits(tail);
            conds.add(`guardian_phone.ilike.%${tail}`);
            conds.add(`guardian_phone_2.ilike.%${tail}`);
            conds.add(`guardian_phone.ilike.%${tailBn}`);
            conds.add(`guardian_phone_2.ilike.%${tailBn}`);
          }
        }

        const orFilter = Array.from(conds).join(',');

        const { data: siblings } = await supabase
          .from('students')
          .select('id, student_name, name_en, roll, registration_number, admission_number, photo_url, class_id, is_active, institution_id, guardian_phone, guardian_phone_2, section, classes(id, class_name), institutions(id, name, logo_url, is_active, config_json, phone)')
          .or(orFilter)
          .eq('is_active', true)
          .order('roll', { ascending: true });

        if (siblings && siblings.length > 0) {
          const activeSiblings = siblings.filter((s: any) => {
            if (s.institutions?.is_active === false) return false;
            let cfg: any = s.institutions?.config_json || {};
            if (typeof cfg === 'string') {
              try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; }
            }
            return cfg.modules?.parent_portal !== false;
          });

          children = activeSiblings.map((s: any) => ({
            id: s.id,
            student_name: s.student_name,
            name_en: s.name_en,
            roll: s.roll,
            registration_number: s.registration_number,
            admission_number: s.admission_number,
            class_id: s.class_id,
            class_name: s.classes?.class_name || '',
            section: s.section || '',
            photo_url: s.photo_url,
            institution_id: s.institution_id,
            institution_name: s.institutions?.name || '',
            institution_logo: s.institutions?.logo_url || '',
            guardian_phone: s.guardian_phone || qPhone
          }));
        }
      } catch (childErr) {
        console.warn('Error fetching siblings in parents API:', childErr);
      }

      const currentChildObj = {
        id: student.id,
        student_name: student.student_name,
        name_en: student.name_en,
        roll: student.roll,
        registration_number: student.registration_number,
        admission_number: student.admission_number,
        class_id: student.class_id,
        class_name: student.classes?.class_name || '',
        section: student.section || '',
        photo_url: student.photo_url,
        institution_id: student.institution_id,
        institution_name: student.institutions?.name || '',
        institution_logo: student.institutions?.logo_url || '',
        guardian_phone: student.guardian_phone || qPhone
      };

      if (!children.some(c => c.id === student.id)) {
        children.unshift(currentChildObj);
      }

      // Fetch In-App Notifications
      let notifications: any[] = [];
      try {
        const cleanPhone = qPhone.replace(/\D/g, '');
        const last10 = cleanPhone.slice(-10);
        const conds = new Set<string>();
        if (student.id) conds.add(`student_id.eq.${student.id}`);
        if (qPhone) conds.add(`guardian_phone.eq.${qPhone}`);
        if (last10) conds.add(`guardian_phone.ilike.%${last10}`);
        if (student.guardian_phone) conds.add(`guardian_phone.eq.${student.guardian_phone}`);

        const { data: notifData } = await supabase
          .from('app_notifications')
          .select('*')
          .or(Array.from(conds).join(','))
          .order('created_at', { ascending: false })
          .limit(50);

        if (notifData && Array.isArray(notifData)) {
          notifications = notifData;
        }
      } catch (notifErr) {
        console.warn('Error fetching notifications in parents API:', notifErr);
      }

      // 7. Hifz & Sabaq Records (Strictly scoped to verified student & institution)
      let hifzRecords: any[] = [];
      try {
        const { data: hifzData } = await supabase
          .from('hifz_records')
          .select('*')
          .eq('student_id', studentId)
          .eq('institution_id', student.institution_id)
          .order('record_date', { ascending: false })
          .limit(180);

        if (hifzData && Array.isArray(hifzData)) {
          hifzRecords = hifzData;
        }
      } catch (hifzErr) {
        console.warn('Error fetching hifz_records in parents API:', hifzErr);
      }

      // 8. Hostel Allocation (with room/warden details) & Recent Gate Passes / Leaves (Strictly scoped to verified student & institution)
      let hostelAllocation: any = null;
      let hostelLeaves: any[] = [];
      try {
        const { data: allocRows } = await supabase
          .from('hostel_allocations')
          .select('id, institution_id, student_id, room_id, seat_number, residential_type, fee_category, monthly_boarding_fee, status, allocated_at')
          .eq('student_id', studentId)
          .eq('institution_id', student.institution_id)
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(2);

        if (allocRows && allocRows.length > 0) {
          const activeAlloc = allocRows.find((a: any) => !!a.room_id) || allocRows[0];
          let roomDetails: any = null;
          if (activeAlloc.room_id) {
            const { data: roomRow } = await supabase
              .from('hostel_rooms')
              .select('id, building_name, floor_name, room_number, room_title, warden_name, warden_phone')
              .eq('id', activeAlloc.room_id)
              .eq('institution_id', student.institution_id)
              .maybeSingle();
            if (roomRow) {
              roomDetails = roomRow;
            }
          }
          hostelAllocation = {
            ...activeAlloc,
            room: roomDetails,
            hostel_rooms: roomDetails,
          };
        }
      } catch (hostelAllocErr) {
        console.warn('Error fetching hostel_allocations in parents API:', hostelAllocErr);
      }

      try {
        const { data: leaveRows } = await supabase
          .from('hostel_leaves')
          .select('*')
          .eq('student_id', studentId)
          .eq('institution_id', student.institution_id)
          .order('created_at', { ascending: false })
          .limit(10);

        if (leaveRows && Array.isArray(leaveRows)) {
          hostelLeaves = leaveRows;
        }
      } catch (hostelLeaveErr) {
        console.warn('Error fetching hostel_leaves in parents API:', hostelLeaveErr);
      }

      // Strip large public_site content (e.g. base64 gallery_urls) from returned institution payload
      let sanitizedInstitution = student.institutions;
      if (sanitizedInstitution && typeof sanitizedInstitution === 'object') {
        const instClone = { ...sanitizedInstitution };
        if (instClone.config_json) {
          let parsedCfg: any = instClone.config_json;
          if (typeof parsedCfg === 'string') {
            try {
              parsedCfg = JSON.parse(parsedCfg);
            } catch {
              parsedCfg = {};
            }
          }
          if (parsedCfg && typeof parsedCfg === 'object' && 'public_site' in parsedCfg) {
            const { public_site: _omittedPublicSite, ...restCfg } = parsedCfg;
            instClone.config_json = restCfg;
          }
        }
        sanitizedInstitution = instClone;
      }
      const sanitizedStudent = {
        ...student,
        institutions: sanitizedInstitution,
      };

      const authorizedStudentIds = Array.from(
        new Set([student.id, ...(children || []).map((c: any) => c?.id)].filter(Boolean).map(String))
      );
      const parentToken = signParentToken({
        phone: student.guardian_phone || qPhone,
        institution_id: student.institution_id,
        student_ids: authorizedStudentIds,
      });
      setParentSessionCookie(res, parentToken);

      return res.status(200).json({
        parent_token: parentToken,
        student: sanitizedStudent,
        children,
        attendance: attendance || [],
        fees: fees || [],
        feeStructures: feeStructures || [],
        studentFeeSettings: studentFeeSettings || [],
        examResults: examResults,
        notices: notices || [],
        parentFeedbacks: parentFeedbacks || [],
        events: upcomingEvents || [],
        classTotal: classTotal || 0,
        institution: sanitizedInstitution,
        notifications: notifications || [],
        hifz_records: hifzRecords || [],
        hostel_allocation: hostelAllocation,
        hostel_leaves: hostelLeaves || []
      });
    }

    return res.status(404).json({ error: 'Action not found' });
  } catch (err: any) {
    console.error(`Parents API error:`, err);
    let msg = err.message || 'Internal server error';
    if (msg.includes('JSON object') || msg.includes('multiple (or no) rows') || msg.includes('PGRST116')) {
      msg = 'প্রদত্ত মোবাইল নম্বর বা আইডি দিয়ে একাধিক শিক্ষার্থী পাওয়া গেছে অথবা তথ্য মেলেনি। অনুগ্রহ করে শিক্ষার্থীর সঠিক রোল নম্বর বা রেজিস্ট্রেশন নম্বর দিয়ে চেষ্টা করুন।';
    }
    return res.status(500).json({ error: msg });
  }
}

