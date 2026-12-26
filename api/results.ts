import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import {
  applyStrictCors,
  verifySupabaseBearerUser,
  authorizeUserForInstitution,
} from '../lib/api-security.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyStrictCors(req, res, 'GET,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  try {
    const supabase = getSupabaseAdmin();
    const authRes = await verifySupabaseBearerUser(req, supabase);
    if (!authRes.ok || !authRes.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const student_id = req.query.student_id || req.query.studentId || req.query.student || req.query.id;

    if (!student_id) {
      return res.status(400).json({
        success: false,
        message: 'Missing student_id query parameter',
      });
    }

    const cleanStudentId = String(student_id).trim();
    if (!UUID_REGEX.test(cleanStudentId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid student_id format',
      });
    }

    // 1. Get student to find institution_id and verify caller belongs to it
    const { data: studentData, error: studentErr } = await supabase
      .from('students')
      .select('institution_id')
      .eq('id', cleanStudentId)
      .maybeSingle();

    if (studentErr) {
      console.error('Student lookup failed in results API:', studentErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }

    if (!studentData) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const institution_id = studentData.institution_id;
    const tenantAuth = await authorizeUserForInstitution(supabase, authRes.user, institution_id);
    if (!tenantAuth.ok) {
      return res.status(tenantAuth.status).json({ success: false, message: tenantAuth.error || 'Forbidden' });
    }

    // 2. Get institution result config
    const { data: instData, error: instErr } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', institution_id)
      .maybeSingle();

    if (instErr) {
      console.error('Institution lookup failed in results API:', instErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }

    const config = typeof instData?.config_json === 'string'
      ? (() => { try { return JSON.parse(instData.config_json); } catch { return {}; } })()
      : (instData?.config_json || {});
    const engine = config.result_engine || 'school';

    let results: any[] = [];

    // 3. Fetch based on engine
    if (engine === 'befaq') {
      const { data: marks, error: marksErr } = await supabase
        .from('befaq_results')
        .select('exam_id, subject_id, marks_obtained')
        .eq('student_id', cleanStudentId)
        .limit(500);

      if (marksErr) {
        console.error('Befaq marks lookup failed:', marksErr);
        return res.status(500).json({ success: false, message: 'Database query failed' });
      }

      if (Array.isArray(marks)) {
        const examIds = Array.from(new Set(marks.map((m: any) => m.exam_id).filter(Boolean)));
        let allSubjects: any[] = [];
        if (examIds.length > 0) {
          const { data: subData } = await supabase
            .from('befaq_subjects')
            .select('id, subject_name, passing_marks, total_marks')
            .in('exam_id', examIds)
            .limit(500);
          if (Array.isArray(subData)) allSubjects = subData;
        }

        results = marks.map((m: any) => {
          const subject = allSubjects.find((s) => s.id === m.subject_id);
          const isPass = m.marks_obtained >= (subject?.passing_marks || 0);
          return {
            exam_id: m.exam_id,
            subject: subject?.subject_name || 'Unknown',
            marks_obtained: m.marks_obtained,
            total_marks: subject?.total_marks || 100,
            passing_marks: subject?.passing_marks || 33,
            status: isPass ? 'Pass' : 'Fail',
          };
        });
      }
    } else {
      const { data: marks, error: marksErr } = await supabase
        .from('exam_marks')
        .select('exam_id, subject_id, marks_obtained')
        .eq('student_id', cleanStudentId)
        .limit(500);

      if (marksErr) {
        console.error('School marks lookup failed:', marksErr);
        return res.status(500).json({ success: false, message: 'Database query failed' });
      }

      if (Array.isArray(marks)) {
        const examIds = Array.from(new Set(marks.map((m: any) => m.exam_id).filter(Boolean)));
        let allSubjects: any[] = [];
        let allExams: any[] = [];

        if (examIds.length > 0) {
          const [{ data: subData }, { data: exData }] = await Promise.all([
            supabase
              .from('exam_subjects')
              .select('id, subject_name, full_marks')
              .in('exam_id', examIds)
              .limit(500),
            supabase
              .from('exams')
              .select('id, exam_name')
              .in('id', examIds)
              .limit(50),
          ]);
          if (Array.isArray(subData)) allSubjects = subData;
          if (Array.isArray(exData)) allExams = exData;
        }

        results = marks.map((m: any) => {
          const subject = allSubjects.find((s) => s.id === m.subject_id);
          const exam = allExams.find((e) => e.id === m.exam_id);
          const fullMarks = subject?.full_marks || 100;
          const percent = (m.marks_obtained / fullMarks) * 100;
          let grade = 'F';
          if (percent >= 80) grade = 'A+';
          else if (percent >= 70) grade = 'A';
          else if (percent >= 60) grade = 'A-';
          else if (percent >= 50) grade = 'B';
          else if (percent >= 40) grade = 'C';
          else if (percent >= 33) grade = 'D';

          return {
            exam: exam?.exam_name || 'Unknown',
            subject: subject?.subject_name || 'Unknown',
            marks_obtained: m.marks_obtained,
            full_marks: fullMarks,
            grade,
          };
        });
      }
    }

    return res.status(200).json({ success: true, data: results });
  } catch (error) {
    console.error('Results API Error:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
}
