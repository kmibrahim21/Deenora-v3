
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
    const rawAcademicYearId = String(
      body.academic_year_id || req.query.academic_year_id || url.searchParams.get('academic_year_id') || ''
    ).trim();
    const requestedAcademicYearId = UUID_RE.test(rawAcademicYearId) ? rawAcademicYearId : '';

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

    const buildSiblingOrFilter = (): string => {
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
      return Array.from(conds).join(',');
    };

    // FAST PATH: Lightweight login response (< 1s) — ParentPortal fetches full dashboard via /api/parents/data
    if (action === 'login') {
      const authorizedSet = new Set<string>([String(student.id)]);
      try {
        const siblingOrFilter = buildSiblingOrFilter();
        if (siblingOrFilter) {
          const { data: siblingIdRows } = await supabase
            .from('students')
            .select('id')
            .or(siblingOrFilter)
            .eq('is_active', true)
            .limit(20);
          (siblingIdRows || []).forEach((row: any) => {
            if (row?.id) authorizedSet.add(String(row.id));
          });
        }
      } catch (sibIdErr) {
        console.warn('Parents API: lightweight sibling ID lookup skipped:', sibIdErr);
      }

      const parentToken = signParentToken({
        phone: student.guardian_phone || qPhone,
        institution_id: student.institution_id,
        student_ids: Array.from(authorizedSet),
      });
      setParentSessionCookie(res, parentToken);

      return res.status(200).json({
        parent_token: parentToken,
        student: {
          id: student.id,
          student_name: student.student_name,
          guardian_phone: student.guardian_phone || qPhone,
          registration_number: student.registration_number,
          institution_id: student.institution_id,
          class_id: student.class_id,
        },
        institution: {
          id: student.institutions?.id || student.institution_id,
          name: student.institutions?.name || '',
          logo_url: student.institutions?.logo_url || '',
          phone: student.institutions?.phone || '',
        },
      });
    }

    if (action === 'data') {
      const studentId = student.id;
      const MAX_INLINE_DATA_URI_LEN = 50 * 1024;
      const stripLargeDataUris = (value: any, depth = 0): any => {
        if (depth > 5 || value === null || value === undefined) return value;
        if (typeof value === 'string') {
          if (value.length > MAX_INLINE_DATA_URI_LEN && /^data:(image|audio|video|application)\//i.test(value)) {
            return '';
          }
          if (value.length > MAX_INLINE_DATA_URI_LEN && (value.startsWith('{') || value.startsWith('['))) {
            try {
              const parsed = JSON.parse(value);
              return JSON.stringify(stripLargeDataUris(parsed, depth + 1));
            } catch {
              return value.replace(
                /data:(image|audio|video|application)\/[a-zA-Z0-9.+_-]+;base64,[A-Za-z0-9+/=]{50000,}/gi,
                ''
              );
            }
          }
          return value;
        }
        if (Array.isArray(value)) {
          return value.map((item) => stripLargeDataUris(item, depth + 1));
        }
        if (typeof value === 'object') {
          const out: Record<string, any> = {};
          for (const [k, v] of Object.entries(value)) {
            out[k] = stripLargeDataUris(v, depth + 1);
          }
          return out;
        }
        return value;
      };

      const todayString = new Date().toISOString().split('T')[0];
      const siblingOrFilter = buildSiblingOrFilter();

      // Build notification OR filter (EN + BN digits)
      const cleanNotifPhone = toEnDigits(qPhone).replace(/\D/g, '');
      const last10Notif = cleanNotifPhone.slice(-10);
      const last10NotifBn = toBnDigits(last10Notif);
      const notifConds = new Set<string>();
      if (student.id) notifConds.add(`student_id.eq.${student.id}`);
      const safeNotifPhone = sanitizeOrFilterValue(toEnDigits(qPhone));
      const safeNotifPhoneBn = sanitizeOrFilterValue(toBnDigits(toEnDigits(qPhone)));
      if (safeNotifPhone) notifConds.add(`guardian_phone.eq.${safeNotifPhone}`);
      if (safeNotifPhoneBn) notifConds.add(`guardian_phone.eq.${safeNotifPhoneBn}`);
      if (last10Notif) notifConds.add(`guardian_phone.ilike.%${last10Notif}`);
      if (last10NotifBn) notifConds.add(`guardian_phone.ilike.%${last10NotifBn}`);
      if (student.guardian_phone) {
        const safeStoredPhone = sanitizeOrFilterValue(student.guardian_phone);
        if (safeStoredPhone) notifConds.add(`guardian_phone.eq.${safeStoredPhone}`);
      }
      const notifOrFilter = Array.from(notifConds).join(',');

      // Parallel independent top-level queries
      const fetchBefaqRows = async (): Promise<{ rows: any[]; table: 'befaq_results' | 'befaq_exam_marks' }> => {
        try {
          const { data: befaqData, error: befaqErr } = await supabase
            .from('befaq_results')
            .select('*, befaq_exams(exam_name, exam_year, created_at, is_published, institution_id, marhala_id, academic_year_id), befaq_subjects(subject_name, total_marks, passing_marks)')
            .eq('student_id', studentId);
          if (!befaqErr && Array.isArray(befaqData) && befaqData.length > 0) {
            return { rows: befaqData, table: 'befaq_results' };
          }
          const { data: altBefaqData, error: altBefaqErr } = await supabase
            .from('befaq_exam_marks')
            .select('*, befaq_exams(exam_name, exam_year, created_at, is_published, institution_id, marhala_id, academic_year_id), befaq_subjects(subject_name, total_marks, passing_marks)')
            .eq('student_id', studentId);
          if (!altBefaqErr && Array.isArray(altBefaqData) && altBefaqData.length > 0) {
            return { rows: altBefaqData, table: 'befaq_exam_marks' };
          }
        } catch (befaqFetchErr) {
          console.warn('Parents API: optional befaq marks lookup skipped:', befaqFetchErr);
        }
        return { rows: [], table: 'befaq_results' };
      };

      const fetchSchoolRows = async (): Promise<any[]> => {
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
            return schoolRes.data;
          }
        } catch (schoolFetchErr) {
          console.warn('Parents API: exam_marks lookup error:', schoolFetchErr);
        }
        return [];
      };

      const safeRun = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
        try {
          return await fn();
        } catch (err) {
          console.warn(`Parents API: ${label} error:`, err);
          return fallback;
        }
      };

      // 1. Fetch institution academic years (strictly tenant-isolated) to resolve active vs requested archived year
      const academicYearsRes = await safeRun(
        'academic_years',
        async () =>
          await supabase
            .from('academic_years')
            .select('id, year_name, status, start_date, end_date')
            .eq('institution_id', student.institution_id)
            .order('start_date', { ascending: false }),
        { data: [] as any[] }
      );
      const academicYears: any[] = Array.isArray(academicYearsRes.data) ? academicYearsRes.data : [];
      const activeYearId: string | null =
        config?.active_academic_year_id && academicYears.some((y) => y.id === config.active_academic_year_id)
          ? config.active_academic_year_id
          : academicYears.find((y) => y.status === 'active')?.id ||
            config?.active_academic_year_id ||
            academicYears[0]?.id ||
            null;
      const selectedYearId: string | null =
        requestedAcademicYearId && academicYears.some((y) => y.id === requestedAcademicYearId)
          ? requestedAcademicYearId
          : activeYearId;
      const selectedYearObj: any = selectedYearId
        ? academicYears.find((y) => y.id === selectedYearId) || null
        : null;
      const isViewingArchivedYear = Boolean(
        selectedYearId && activeYearId && selectedYearId !== activeYearId
      );
      const yearStartDate = selectedYearObj?.start_date ? String(selectedYearObj.start_date).slice(0, 10) : '';
      const yearEndDate = selectedYearObj?.end_date ? String(selectedYearObj.end_date).slice(0, 10) : '';
      const yearStartYm = yearStartDate ? yearStartDate.slice(0, 7) : '';
      const yearEndYm = yearEndDate ? yearEndDate.slice(0, 7) : '';

      // 1b. Historical class name & id for archived year (never mutates student.class_id)
      let displayClassName: string = student.classes?.class_name || '';
      let historicalClassId: string | null = null;
      if (isViewingArchivedYear && selectedYearId) {
        await safeRun(
          'promotion_logs_history',
          async () => {
            let logRes: any = await supabase
              .from('promotion_logs')
              .select('from_class, to_class')
              .eq('institution_id', student.institution_id)
              .eq('student_id', studentId)
              .eq('academic_year_from', selectedYearId)
              .order('created_at', { ascending: false })
              .limit(1);
            if (logRes.error && isMissingColErr(logRes.error)) {
              logRes = await supabase
                .from('promotion_logs')
                .select('from_class_id, to_class_id')
                .eq('institution_id', student.institution_id)
                .eq('student_id', studentId)
                .eq('academic_year_from_id', selectedYearId)
                .limit(1);
            }
            const logRow = !logRes.error && Array.isArray(logRes.data) ? logRes.data[0] : null;
            if (logRow) {
              const rawFrom = String(logRow.from_class ?? logRow.from_class_id ?? '').trim();
              if (rawFrom) {
                if (UUID_RE.test(rawFrom)) {
                  historicalClassId = rawFrom;
                  const { data: clsRow } = await supabase
                    .from('classes')
                    .select('class_name')
                    .eq('id', rawFrom)
                    .eq('institution_id', student.institution_id)
                    .maybeSingle();
                  if (clsRow?.class_name) {
                    displayClassName = clsRow.class_name;
                  }
                } else {
                  displayClassName = rawFrom;
                  const { data: clsRow } = await supabase
                    .from('classes')
                    .select('id')
                    .eq('institution_id', student.institution_id)
                    .eq('class_name', rawFrom)
                    .maybeSingle();
                  if (clsRow?.id) {
                    historicalClassId = clsRow.id;
                  }
                }
              }
            }
            return null;
          },
          null
        );
      }

      // Fee structures query builder (scoped to student's class — or historical class in archived year)
      const effectiveFeeClassId = (isViewingArchivedYear && historicalClassId) ? historicalClassId : student.class_id;
      let feeStructuresQuery = supabase
        .from('fee_structures')
        .select('*')
        .eq('institution_id', student.institution_id);
      feeStructuresQuery = effectiveFeeClassId
        ? feeStructuresQuery.or(`class_id.eq.${effectiveFeeClassId},class_id.is.null`)
        : feeStructuresQuery.is('class_id', null);

      const fetchAttendanceScoped = async (): Promise<{ data: any[] }> => {
        const buildBase = () =>
          supabase
            .from('attendance')
            .select('*')
            .eq('student_id', studentId)
            .order('date', { ascending: false });

        if (!selectedYearId && !(yearStartDate && yearEndDate)) {
          const r = await buildBase();
          return { data: r.data || [] };
        }

        let r: any;
        if (selectedYearId && yearStartDate && yearEndDate) {
          r = await buildBase().or(
            `academic_year_id.eq.${selectedYearId},and(academic_year_id.is.null,date.gte.${yearStartDate},date.lte.${yearEndDate})`
          );
        } else if (selectedYearId) {
          r = await buildBase().eq('academic_year_id', selectedYearId);
        } else {
          r = await buildBase().gte('date', yearStartDate).lte('date', yearEndDate);
        }

        if (r.error && isMissingColErr(r.error)) {
          const fallback = yearStartDate && yearEndDate
            ? await buildBase().gte('date', yearStartDate).lte('date', yearEndDate)
            : await buildBase();
          return { data: fallback.data || [] };
        }
        return { data: r.data || [] };
      };

      const fetchFeesScoped = async (): Promise<{ data: any[] }> => {
        const buildBase = () =>
          supabase
            .from('fees')
            .select('*')
            .eq('student_id', studentId)
            .order('month', { ascending: false });

        if (!selectedYearId && !(yearStartYm && yearEndYm)) {
          const r = await buildBase();
          return { data: r.data || [] };
        }

        let r: any;
        if (selectedYearId && yearStartYm && yearEndYm) {
          r = await buildBase().or(
            `academic_year_id.eq.${selectedYearId},and(academic_year_id.is.null,month.gte.${yearStartYm},month.lte.${yearEndYm})`
          );
        } else if (selectedYearId) {
          r = await buildBase().eq('academic_year_id', selectedYearId);
        } else {
          r = await buildBase().gte('month', yearStartYm).lte('month', yearEndYm);
        }

        if (r.error && isMissingColErr(r.error)) {
          const fallback = yearStartYm && yearEndYm
            ? await buildBase().gte('month', yearStartYm).lte('month', yearEndYm)
            : await buildBase();
          return { data: fallback.data || [] };
        }
        return { data: r.data || [] };
      };

      const fetchClassTotalScoped = async (): Promise<{ count: number }> => {
        const targetClassId = (isViewingArchivedYear && historicalClassId) ? historicalClassId : student.class_id;
        if (!targetClassId) return { count: 0 };

        if (selectedYearId && !isViewingArchivedYear) {
          const r: any = await supabase
            .from('students')
            .select('*', { count: 'exact', head: true })
            .eq('institution_id', student.institution_id)
            .eq('class_id', targetClassId)
            .eq('is_active', true)
            .eq('academic_year_id', selectedYearId);
          if (!r.error) return { count: r.count || 0 };
        }

        const fallback = await supabase
          .from('students')
          .select('*', { count: 'exact', head: true })
          .eq('institution_id', student.institution_id)
          .eq('class_id', targetClassId)
          .eq('is_active', true);
        return { count: fallback.count || 0 };
      };

      const peerClassIds = Array.from(
        new Set([student.class_id, historicalClassId].filter(Boolean) as string[])
      );

      const [
        attendanceRes,
        feesRes,
        feeStructuresRes,
        studentFeeSettingsRes,
        studentsInClassRes,
        befaqFetchResult,
        schoolRows,
        rawNoticesRes,
        fbRes,
        classTotalRes,
        upcomingEventsRes,
        siblingsRes,
        notifRes,
        hifzRes,
        hostelAllocRes,
        hostelLeaveRes,
      ] = await Promise.all([
        safeRun('attendance', fetchAttendanceScoped, { data: [] as any[] }),
        safeRun('fees', fetchFeesScoped, { data: [] as any[] }),
        feeStructuresQuery,
        supabase
          .from('student_fee_settings')
          .select('*')
          .eq('student_id', studentId),
        peerClassIds.length > 0
          ? supabase
              .from('students')
              .select('id, roll, academic_year_id')
              .in('class_id', peerClassIds)
              .eq('institution_id', student.institution_id)
          : Promise.resolve({ data: [] as any[] }),
        fetchBefaqRows(),
        fetchSchoolRows(),
        supabase
          .from('messages')
          .select('*')
          .eq('institution_id', student.institution_id)
          .is('conversation_id', null)
          .or('class_name.is.null,and(class_name.neq.__PARENT_FEEDBACK__,class_name.neq.__PUBLIC_PAYMENT__)')
          .order('created_at', { ascending: false })
          .limit(30),
        safeRun(
          'parentFeedbacks',
          async () =>
            await supabase
              .from('messages')
              .select('*')
              .eq('institution_id', student.institution_id)
              .eq('class_name', '__PARENT_FEEDBACK__')
              .order('created_at', { ascending: false })
              .limit(50),
          { data: [] as any[] }
        ),
        safeRun('classTotal', fetchClassTotalScoped, { count: 0 }),
        supabase
          .from('calendar_events')
          .select('*')
          .eq('institution_id', student.institution_id)
          .gte('event_date', todayString)
          .order('event_date', { ascending: true })
          .limit(10),
        siblingOrFilter
          ? safeRun(
              'siblings',
              async () =>
                await supabase
                  .from('students')
                  .select('id, student_name, name_en, roll, registration_number, admission_number, photo_url, class_id, is_active, institution_id, guardian_phone, guardian_phone_2, section, classes(id, class_name), institutions(id, name, logo_url, is_active, config_json, phone)')
                  .or(siblingOrFilter)
                  .eq('is_active', true)
                  .order('roll', { ascending: true }),
              { data: [] as any[] }
            )
          : Promise.resolve({ data: [] as any[] }),
        notifOrFilter
          ? safeRun(
              'notifications',
              async () =>
                await supabase
                  .from('app_notifications')
                  .select('*')
                  .or(notifOrFilter)
                  .order('created_at', { ascending: false })
                  .limit(50),
              { data: [] as any[] }
            )
          : Promise.resolve({ data: [] as any[] }),
        safeRun(
          'hifz_records',
          async () =>
            await supabase
              .from('hifz_records')
              .select('*')
              .eq('student_id', studentId)
              .eq('institution_id', student.institution_id)
              .order('record_date', { ascending: false })
              .limit(180),
          { data: [] as any[] }
        ),
        safeRun(
          'hostel_allocations',
          async () =>
            await supabase
              .from('hostel_allocations')
              .select('id, institution_id, student_id, room_id, seat_number, residential_type, fee_category, monthly_boarding_fee, status, allocated_at')
              .eq('student_id', studentId)
              .eq('institution_id', student.institution_id)
              .eq('status', 'active')
              .order('created_at', { ascending: false })
              .limit(2),
          { data: [] as any[] }
        ),
        safeRun(
          'hostel_leaves',
          async () =>
            await supabase
              .from('hostel_leaves')
              .select('*')
              .eq('student_id', studentId)
              .eq('institution_id', student.institution_id)
              .order('created_at', { ascending: false })
              .limit(10),
          { data: [] as any[] }
        ),
      ]);

      const attendance = attendanceRes.data;
      const fees = feesRes.data;
      const rawFeeStructures: any[] = Array.isArray(feeStructuresRes.data) ? feeStructuresRes.data : [];
      const feeStructures = rawFeeStructures.filter((fs) => {
        if (!selectedYearId || !selectedYearObj) return true;
        if (fs?.academic_year_id) {
          return String(fs.academic_year_id) === String(selectedYearId);
        }
        // Legacy structure with academic_year_id IS NULL: keep only if start_date/due_date overlaps selected year
        if (yearStartYm && yearEndYm) {
          const fsStartYm = fs?.start_date ? String(fs.start_date).slice(0, 7) : '';
          const fsDueYm = fs?.due_date ? String(fs.due_date).slice(0, 7) : '';
          if (fsStartYm && fsStartYm > yearEndYm) return false;
          if (fsDueYm && fsDueYm < yearStartYm) return false;
        }
        return true;
      });
      const studentFeeSettings = studentFeeSettingsRes.data;
      const classStudentsList: Array<{ id: string; roll: any; academic_year_id?: string | null }> = Array.isArray(studentsInClassRes.data)
        ? studentsInClassRes.data
        : [];
      const classStudentIds: string[] = classStudentsList.map((s) => s.id);
      const classStudentRollMap = new Map<string, number>();
      classStudentsList.forEach((s) => {
        classStudentRollMap.set(s.id, parseInt(String(s.roll ?? '0'), 10) || 0);
      });

      const befaqRows = befaqFetchResult.rows;
      const befaqMarksTable = befaqFetchResult.table;
      const rawNotices = rawNoticesRes.data;
      const classTotal = classTotalRes.count;
      const upcomingEvents = upcomingEventsRes.data;
      const notifications: any[] = Array.isArray(notifRes.data) ? notifRes.data : [];
      const hifzRecords: any[] = Array.isArray(hifzRes.data) ? hifzRes.data : [];
      const hostelLeaves: any[] = Array.isArray(hostelLeaveRes.data) ? hostelLeaveRes.data : [];

      const matchesSelectedYearForExam = (examRec: any, isBefaq: boolean): boolean => {
        if (!selectedYearId || !selectedYearObj) return true;
        if (examRec?.academic_year_id) {
          return String(examRec.academic_year_id) === String(selectedYearId);
        }
        if (!yearStartDate || !yearEndDate) return true;
        if (isBefaq && examRec?.exam_year && /^\d{4}$/.test(String(examRec.exam_year).trim())) {
          const ey = String(examRec.exam_year).trim();
          return ey >= yearStartDate.slice(0, 4) && ey <= yearEndDate.slice(0, 4);
        }
        const rawDate = isBefaq ? (examRec?.created_at || '') : (examRec?.exam_date || examRec?.created_at || '');
        const dateOnly = rawDate ? String(rawDate).slice(0, 10) : '';
        if (!dateOnly) return false;
        return dateOnly >= yearStartDate && dateOnly <= yearEndDate;
      };

      // 3. Exam Results (Merge Befaq & School marks strictly scoped to selected academic year)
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
      befaqRows.forEach(r => {
        const examRec = Array.isArray(r.befaq_exams) ? r.befaq_exams[0] : r.befaq_exams;
        const subRec = Array.isArray(r.befaq_subjects) ? r.befaq_subjects[0] : r.befaq_subjects;
        if (
          examRec &&
          (!examRec.institution_id || examRec.institution_id === student.institution_id) &&
          matchesSelectedYearForExam(examRec, true)
        ) {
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
      schoolRows.forEach(r => {
        const examRec = Array.isArray(r.exams) ? r.exams[0] : r.exams;
        const subRec = Array.isArray(r.exam_subjects) ? r.exam_subjects[0] : r.exam_subjects;
        if (
          examRec &&
          (!examRec.institution_id || examRec.institution_id === student.institution_id) &&
          matchesSelectedYearForExam(examRec, false)
        ) {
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

      const befaqExamIds = Array.from(
        new Set(mergedResultRows.filter(r => r.source === 'befaq').map(r => r.exam_id).filter(Boolean))
      );
      const schoolExamIds = Array.from(
        new Set(mergedResultRows.filter(r => r.source === 'school').map(r => r.exam_id).filter(Boolean))
      );
      const allocRows = Array.isArray(hostelAllocRes.data) ? hostelAllocRes.data : [];
      const activeHostelAlloc = allocRows.length > 0
        ? (allocRows.find((a: any) => !!a.room_id) || allocRows[0])
        : null;

      // Parallel dependent queries (exam subjects, peer marks for ranking, hostel room details)
      const [befaqMetaRes, schoolMetaRes, hostelRoomRes] = await Promise.all([
        befaqExamIds.length > 0
          ? safeRun(
              'befaq subjects/ranks',
              async () => {
                const [subRes, marksRes] = await Promise.all([
                  supabase.from('befaq_subjects').select('*').in('exam_id', befaqExamIds),
                  classStudentIds.length > 0
                    ? supabase
                        .from(befaqMarksTable)
                        .select('student_id, exam_id, subject_id, marks_obtained')
                        .in('exam_id', befaqExamIds)
                        .in('student_id', classStudentIds)
                    : Promise.resolve({ data: [] as any[] }),
                ]);
                return { subjects: subRes.data || [], classMarks: marksRes.data || [] };
              },
              { subjects: [] as any[], classMarks: [] as any[] }
            )
          : Promise.resolve({ subjects: [] as any[], classMarks: [] as any[] }),
        schoolExamIds.length > 0
          ? safeRun(
              'school subjects/ranks',
              async () => {
                const fetchSchoolPeerMarks = async () => {
                  if (classStudentIds.length === 0) return [];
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
                  return classMarksRes.data || [];
                };
                const [subRes, classMarks] = await Promise.all([
                  supabase.from('exam_subjects').select('*').in('exam_id', schoolExamIds),
                  fetchSchoolPeerMarks(),
                ]);
                return { subjects: subRes.data || [], classMarks };
              },
              { subjects: [] as any[], classMarks: [] as any[] }
            )
          : Promise.resolve({ subjects: [] as any[], classMarks: [] as any[] }),
        activeHostelAlloc?.room_id
          ? safeRun(
              'hostel_rooms',
              async () =>
                await supabase
                  .from('hostel_rooms')
                  .select('id, building_name, floor_name, room_number, room_title, warden_name, warden_phone')
                  .eq('id', activeHostelAlloc.room_id)
                  .eq('institution_id', student.institution_id)
                  .maybeSingle(),
              { data: null }
            )
          : Promise.resolve({ data: null }),
      ]);

      const befaqSubjectsAll: any[] = befaqMetaRes.subjects;
      const schoolSubjectsAll: any[] = schoolMetaRes.subjects;
      const befaqClassPeerMarks = new Map<string, Map<string, Map<string, any>>>();
      const schoolClassPeerMarks = new Map<string, Map<string, Map<string, any>>>();

      befaqMetaRes.classMarks.forEach((m: any) => {
        if (!befaqClassPeerMarks.has(m.exam_id)) befaqClassPeerMarks.set(m.exam_id, new Map());
        const byStudent = befaqClassPeerMarks.get(m.exam_id)!;
        if (!byStudent.has(m.student_id)) byStudent.set(m.student_id, new Map());
        byStudent.get(m.student_id)!.set(m.subject_id, m);
      });
      schoolMetaRes.classMarks.forEach((m: any) => {
        if (!schoolClassPeerMarks.has(m.exam_id)) schoolClassPeerMarks.set(m.exam_id, new Map());
        const byStudent = schoolClassPeerMarks.get(m.exam_id)!;
        if (!byStudent.has(m.student_id)) byStudent.set(m.student_id, new Map());
        byStudent.get(m.student_id)!.set(m.subject_id, m);
      });

      const hostelAllocation: any = activeHostelAlloc
        ? {
            ...activeHostelAlloc,
            room: hostelRoomRes.data || null,
            hostel_rooms: hostelRoomRes.data || null,
          }
        : null;

      // 4. Filter Notices & Diaries (latest 25, stripping large inline base64 data URIs > 50 KB)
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

      const notices = (rawNotices || [])
        .filter(n => {
          try {
            if (isFeedbackRecord(n)) return false;

            const payload = parseMessagePayload(n.message);
            if (isFeedbackRecord(n, payload)) return false;

            if (payload && payload.status === 'draft') return false;

            const msgClass = (n.class_name || '').trim();
            const targetClassGroup = (payload?.classGroup || payload?.target_class || payload?.class || '').trim();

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

            if (msgClass.startsWith('APP_SYLLABUS_')) {
              return isForStudentClass(msgClass.replace('APP_SYLLABUS_', '').trim());
            }
            if (msgClass.startsWith('APP_SUGGESTION_')) {
              return isForStudentClass(msgClass.replace('APP_SUGGESTION_', '').trim());
            }
            if (msgClass.startsWith('APP_ROUTINE_')) {
              return isForStudentClass(msgClass.replace('APP_ROUTINE_', '').trim());
            }

            return isForStudentClass(msgClass);
          } catch {
            return false;
          }
        })
        .slice(0, 25)
        .map((n) => stripLargeDataUris(n));

      // 4b. Private Parent Feedback & Complaint Box (Strictly isolated per verified student_id)
      const fbRows: any[] = Array.isArray(fbRes.data) ? fbRes.data : [];
      const parentFeedbacks = fbRows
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
              if (!isTie) currentRank++;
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

        exam.remarks = student.remarks || (studentEval.is_passed ? 'অভিনন্দন! চমৎকার ফলাফল।' : 'অধ্যবসায়ে মনোযোগী হও।');
        delete exam._source;
        delete exam._studentMarkMap;
      });

      const examResults = Array.from(examMap.values()).sort((a, b) => {
        const tB = new Date(b.date || 0).getTime() || 0;
        const tA = new Date(a.date || 0).getTime() || 0;
        return tB - tA;
      });

      // Build children[] without duplicating heavy institution objects
      let children: any[] = [];
      const siblings = siblingsRes.data;
      if (siblings && siblings.length > 0) {
        const activeSiblings = siblings.filter((s: any) => {
          if (s.institutions?.is_active === false) return false;
          let cfg: any = s.institutions?.config_json || {};
          if (typeof cfg === 'string') {
            try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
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
          guardian_phone: s.guardian_phone || qPhone,
          institutions: {
            id: s.institutions?.id || s.institution_id,
            name: s.institutions?.name || '',
            logo_url: s.institutions?.logo_url || '',
            phone: s.institutions?.phone || '',
          },
        }));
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
        guardian_phone: student.guardian_phone || qPhone,
        institutions: {
          id: student.institutions?.id || student.institution_id,
          name: student.institutions?.name || '',
          logo_url: student.institutions?.logo_url || '',
          phone: student.institutions?.phone || '',
        },
      };

      if (!children.some(c => c.id === student.id)) {
        children.unshift(currentChildObj);
      }

      // Strip heavy admin-only keys from config_json while preserving every key ParentPortal uses
      const buildParentSafeConfig = (rawCfg: any): Record<string, any> => {
        let parsedCfg: any = rawCfg;
        if (typeof parsedCfg === 'string') {
          try { parsedCfg = JSON.parse(parsedCfg); } catch { parsedCfg = {}; }
        }
        if (!parsedCfg || typeof parsedCfg !== 'object') return {};

        const safe: Record<string, any> = {};
        const allowKeys = [
          'modules',
          'features',
          'active_academic_year_id',
          'academic_year_start',
          'fee_engine',
          'result_engine',
          'result_system',
          'theme',
          'phone',
          'institution_type',
          'account_type',
          'optional_subject_total_mode',
          'merit_ranking_mode',
          'class_result_engines',
          'class_result_systems',
        ];
        for (const k of allowKeys) {
          if (parsedCfg[k] !== undefined) safe[k] = parsedCfg[k];
        }

        // Keep only published exam routines relevant to this student's class (ParentPortal renders them)
        if (Array.isArray(parsedCfg.saved_exam_routines)) {
          const cid = student.class_id || student.classes?.id;
          safe.saved_exam_routines = parsedCfg.saved_exam_routines.filter((r: any) => {
            if (!r || r.is_published === false) return false;
            if (!cid) return true;
            if (r.routineSelectionMode === 'class' && r.selectedRoutineClassId && r.selectedRoutineClassId !== cid) {
              return false;
            }
            if (
              r.routineSelectionMode !== 'class' &&
              Array.isArray(r.selectedMasterClassIds) &&
              r.selectedMasterClassIds.length > 0 &&
              !r.selectedMasterClassIds.includes(cid)
            ) {
              return false;
            }
            return true;
          });
        }
        return safe;
      };

      let sanitizedInstitution = student.institutions;
      if (sanitizedInstitution && typeof sanitizedInstitution === 'object') {
        const instClone = { ...sanitizedInstitution };
        if (instClone.config_json !== undefined) {
          instClone.config_json = buildParentSafeConfig(instClone.config_json);
        }
        sanitizedInstitution = instClone;
      }
      const sanitizedStudent = {
        ...student,
        display_class_name: displayClassName,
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
        display_class_name: displayClassName,
        children,
        academicYears,
        activeAcademicYearId: activeYearId,
        selectedAcademicYear: selectedYearObj,
        attendance: attendance || [],
        fees: fees || [],
        feeStructures: feeStructures || [],
        studentFeeSettings: studentFeeSettings || [],
        examResults,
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

