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

    const institute = req.query.institute || req.query.institution || req.query.institute_code || req.query.instituteCode;
    const student = req.query.student || req.query.student_id || req.query.studentId || req.query.id || req.query.admission_number;

    if (!institute || !student) {
      return res.status(400).json({
        success: false,
        message: 'Missing institute or student query parameters',
      });
    }

    const cleanInstitute = String(institute).trim().slice(0, 120);
    const cleanStudent = String(student).trim().slice(0, 120);

    if (!cleanInstitute || !cleanStudent) {
      return res.status(400).json({
        success: false,
        message: 'Invalid institute or student query parameters',
      });
    }

    // Lookup institution safely (parameterized eq/ilike, avoid filter injection characters)
    const safeInstTerm = cleanInstitute.replace(/[,()%*\\]/g, '').trim();
    if (!safeInstTerm) {
      return res.status(400).json({ success: false, message: 'Invalid institute identifier' });
    }

    let instRow: any = null;
    const { data: instByCode, error: instCodeErr } = await supabase
      .from('institutions')
      .select('id, name, logo_url')
      .ilike('institute_code', safeInstTerm)
      .limit(1)
      .maybeSingle();

    if (instCodeErr) {
      console.error('Institution code query failed:', instCodeErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }
    instRow = instByCode;

    if (!instRow) {
      const { data: instByName, error: instNameErr } = await supabase
        .from('institutions')
        .select('id, name, logo_url')
        .ilike('name', safeInstTerm)
        .limit(1)
        .maybeSingle();
      if (instNameErr) {
        console.error('Institution name query failed:', instNameErr);
        return res.status(500).json({ success: false, message: 'Database query failed' });
      }
      instRow = instByName;
    }

    if (!instRow) {
      return res.status(404).json({ success: false, message: 'Institution not found' });
    }

    const tenantAuth = await authorizeUserForInstitution(supabase, authRes.user, instRow.id);
    if (!tenantAuth.ok) {
      return res.status(tenantAuth.status).json({ success: false, message: tenantAuth.error || 'Forbidden' });
    }

    const safeStudentTerm = cleanStudent.replace(/[,()%*\\]/g, '').trim();
    if (!safeStudentTerm) {
      return res.status(400).json({ success: false, message: 'Invalid student identifier' });
    }

    let studentData: any = null;
    let studentErr: any = null;

    if (UUID_REGEX.test(safeStudentTerm)) {
      const r = await supabase
        .from('students')
        .select('id, student_name, roll, admission_number, guardian_name, guardian_phone, photo_url, institution_id, classes(class_name)')
        .eq('institution_id', instRow.id)
        .eq('id', safeStudentTerm)
        .limit(1)
        .maybeSingle();
      studentData = r.data;
      studentErr = r.error;
    } else {
      const r = await supabase
        .from('students')
        .select('id, student_name, roll, admission_number, guardian_name, guardian_phone, photo_url, institution_id, classes(class_name)')
        .eq('institution_id', instRow.id)
        .ilike('admission_number', `%${safeStudentTerm}%`)
        .limit(1)
        .maybeSingle();
      studentData = r.data;
      studentErr = r.error;

      if (!studentData && !studentErr && /^\d+$/.test(safeStudentTerm)) {
        const rollNum = Number(safeStudentTerm);
        const r2 = await supabase
          .from('students')
          .select('id, student_name, roll, admission_number, guardian_name, guardian_phone, photo_url, institution_id, classes(class_name)')
          .eq('institution_id', instRow.id)
          .eq('roll', rollNum)
          .limit(1)
          .maybeSingle();
        studentData = r2.data;
        studentErr = r2.error;
      }
    }

    if (studentErr) {
      console.error('Student query failed:', studentErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }

    if (!studentData) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    return res.status(200).json({
      success: true,
      data: {
        id: studentData.id,
        name: studentData.student_name,
        roll: studentData.roll,
        admission_number: studentData.admission_number,
        guardian_name: studentData.guardian_name,
        guardian_phone: studentData.guardian_phone,
        class_name: studentData.classes?.class_name || null,
        photo_url: studentData.photo_url,
        institution: instRow,
      },
    });
  } catch (error) {
    console.error('Student API Error:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
}
