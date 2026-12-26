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

    // Verify target student exists and caller belongs to its institution
    const { data: studentRow, error: studentErr } = await supabase
      .from('students')
      .select('id, institution_id')
      .eq('id', cleanStudentId)
      .maybeSingle();

    if (studentErr) {
      console.error('Student lookup error in attendance API:', studentErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }

    if (!studentRow) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const tenantAuth = await authorizeUserForInstitution(supabase, authRes.user, studentRow.institution_id);
    if (!tenantAuth.ok) {
      return res.status(tenantAuth.status).json({ success: false, message: tenantAuth.error || 'Forbidden' });
    }

    const { data, error: attErr } = await supabase
      .from('attendance')
      .select('id, date, status, session, late_minutes')
      .eq('student_id', cleanStudentId)
      .order('date', { ascending: false })
      .limit(100);

    if (attErr) {
      console.error('Supabase Attendance Query Error:', attErr);
      return res.status(500).json({ success: false, message: 'Database query failed' });
    }

    return res.status(200).json({
      success: true,
      data: Array.isArray(data) ? data : [],
    });
  } catch (error) {
    console.error('Attendance API Error:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
}
