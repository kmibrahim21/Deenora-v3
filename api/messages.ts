import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizePostgrestFilterValue(value: string): string {
  return String(value || '')
    .replace(/[(),.*]/g, '')
    .trim()
    .slice(0, 120);
}

function parseCfg(cfg: any): Record<string, any> {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try { return JSON.parse(cfg) || {}; } catch { return {}; }
  }
  return typeof cfg === 'object' ? { ...cfg } : {};
}

async function verifyMessageWriteAccess(
  req: VercelRequest,
  targetInstitutionId: string | null
): Promise<{ ok: boolean; status: number; error?: string }> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized: Missing access token' };
  }

  const supabase = getSupabaseAdmin();
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired token' };
  }

  const user = userData.user;
  const userEmail = (user.email || '').trim().toLowerCase();
  const superAdminEmails = [
    'kmibrahim@gmail.com',
    'thedevomix@gmail.com',
    'ibrahimkhan269596@gmail.com',
    'admin@deenora.com'
  ];

  const [{ data: callerProfile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
    supabase.from('profiles').select('id, role, institution_id, permissions').eq('id', user.id).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin, config_json').eq('id', user.id).maybeSingle(),
    supabase.from('teachers').select('id, institution_id, is_active').eq('id', user.id).maybeSingle()
  ]);

  const role = String(callerProfile?.role || user.app_metadata?.role || '').toLowerCase();
  const isSuperOrManager =
    superAdminEmails.includes(userEmail) ||
    Boolean(callerInst?.is_super_admin) ||
    role === 'super_admin' ||
    role === 'manager';

  if (isSuperOrManager) {
    return { ok: true, status: 200 };
  }

  if (!targetInstitutionId) {
    return { ok: false, status: 403, error: 'Forbidden: Target institution not found' };
  }

  const callerInstIds = new Set<string>(
    [user.id, callerProfile?.institution_id, callerTeacher?.institution_id].filter(Boolean) as string[]
  );
  if (callerInstIds.has(targetInstitutionId)) {
    return { ok: true, status: 200 };
  }

  // Allow parent institution admin to update child branch messages
  const { data: targetInst } = await supabase
    .from('institutions')
    .select('id, config_json')
    .eq('id', targetInstitutionId)
    .maybeSingle();

  const parentId = parseCfg(targetInst?.config_json)?.parent_institution_id;
  if (parentId && callerInstIds.has(parentId)) {
    return { ok: true, status: 200 };
  }

  return { ok: false, status: 403, error: 'Forbidden: Not authorized to modify messages for this institution' };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { id, class_name, title, message: msgBody, sender_name } = req.body || {};
      if (!id) {
        return res.status(400).json({ success: false, message: 'id is required for update' });
      }

      if (!SUPABASE_URL || !SUPABASE_KEY) {
        return res.status(500).json({ success: false, message: 'Server configuration error' });
      }

      const supabase = getSupabaseAdmin();
      const { data: existingMsg, error: existingErr } = await supabase
        .from('messages')
        .select('id, institution_id')
        .eq('id', String(id))
        .maybeSingle();

      if (existingErr || !existingMsg) {
        return res.status(404).json({ success: false, message: 'Message not found' });
      }

      const authCheck = await verifyMessageWriteAccess(req, existingMsg.institution_id || null);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ success: false, message: authCheck.error });
      }

      const stringifiedMessage = typeof msgBody === 'string' ? msgBody : JSON.stringify(msgBody);

      const { data, error } = await supabase
        .from('messages')
        .update({
          class_name,
          title,
          message: stringifiedMessage,
          sender_name: sender_name || 'Admin',
          updated_at: new Date().toISOString()
        })
        .eq('id', String(id))
        .select();

      if (error) {
        return res.status(400).json({ success: false, message: error.message || 'Failed to update message' });
      }

      return res.status(200).json({ success: true, data });
    } catch (error: any) {
      console.error('API Error updating message:', error);
      return res.status(500).json({ success: false, message: error.message || 'Error updating message' });
    }
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=120');

  try {
    const { class_name, institution_id, institute } = req.query;

    if (!class_name) {
      return res.status(400).json({ success: false, message: 'class_name query parameter is required' });
    }

    if (!SUPABASE_URL || !SUPABASE_KEY) {
      return res.status(500).json({ success: false, message: 'Server configuration error' });
    }

    let resolvedInstitutionId = institution_id ? String(institution_id).trim() : null;
    if (resolvedInstitutionId && !UUID_REGEX.test(resolvedInstitutionId)) {
      return res.status(400).json({ success: false, message: 'Invalid institution_id format' });
    }

    // If institute code provided, resolve to ID
    if (!resolvedInstitutionId && institute) {
      const cleanInstituteCode = sanitizePostgrestFilterValue(String(institute));
      if (cleanInstituteCode) {
        const instUrl = `${SUPABASE_URL}/rest/v1/institutions?select=id&institute_code=ilike.${encodeURIComponent(cleanInstituteCode)}`;
        const instRes = await fetch(instUrl, {
          headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
        });
        if (instRes.ok) {
          const instData = await instRes.json();
          if (instData && instData.length > 0 && UUID_REGEX.test(String(instData[0].id || ''))) {
            resolvedInstitutionId = instData[0].id;
          }
        }
      }
    }

    const targetClass = sanitizePostgrestFilterValue(String(class_name));
    if (!targetClass) {
      return res.status(400).json({ success: false, message: 'Invalid class_name parameter' });
    }

    // Include messages for the specific class, 'All', and special app types
    const orConditions = [
      `class_name.eq.${encodeURIComponent(targetClass)}`,
      `class_name.eq.All`,
      `class_name.eq.APP_NOTICE`,
      `class_name.eq.APP_HOLIDAY`,
      `class_name.eq.APP_PTM`,
      `class_name.eq.APP_EVENT`,
      `class_name.eq.APP_ROUTINE_${encodeURIComponent(targetClass)}`,
      `class_name.eq.APP_SYLLABUS_${encodeURIComponent(targetClass)}`
    ];
    let filter = `or=(${orConditions.join(',')})`;

    if (resolvedInstitutionId) {
      filter += `&institution_id=eq.${encodeURIComponent(resolvedInstitutionId)}`;
    }

    let apiUrl = `${SUPABASE_URL}/rest/v1/messages?${filter}&order=created_at.desc&limit=50`;

    let response = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json'
      }
    });

    let data = await response.json();

    // Fallback logic if table doesn't exist yet or if we want to merge with voice broadcasts
    if (!response.ok && data.code === '42P01') {
      let vbFilter = `target_class_name=eq.${encodeURIComponent(targetClass)}`;
      if (resolvedInstitutionId) vbFilter += `&institution_id=eq.${encodeURIComponent(resolvedInstitutionId)}`;
      apiUrl = `${SUPABASE_URL}/rest/v1/voice_broadcasts?${vbFilter}&order=created_at.desc&limit=50`;

      response = await fetch(apiUrl, {
        method: 'GET',
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` }
      });
      data = await response.json();
    }

    if (!response.ok) {
      return res.status(response.status).json({ success: false, message: data.message || 'Error fetching messages' });
    }

    let resultList = Array.isArray(data) ? data : [];
    if (class_name && String(class_name).toLowerCase() !== 'all') {
      const targetCls = String(class_name).trim().toLowerCase();
      resultList = resultList.filter((item: any) => {
        try {
          const payload = typeof item.message === 'string' ? JSON.parse(item.message) : (item.message || {});
          if (payload?.status === 'draft') return false;
          const classGroup = (payload?.classGroup || payload?.target_class || '').trim().toLowerCase();
          if (classGroup && classGroup !== 'all' && classGroup !== 'all classes' && classGroup !== 'সকল' && classGroup !== 'সকল শ্রেণী' && classGroup !== 'সকল শ্রেণি' && classGroup !== 'সকলের জন্য' && classGroup !== 'সব') {
            if (classGroup !== targetCls && classGroup.replace(/\s+/g, '') !== targetCls.replace(/\s+/g, '')) {
              return false;
            }
          }
        } catch (e) {}
        return true;
      });
    }

    return res.status(200).json({ success: true, data: resultList });

  } catch (error: any) {
    console.error('API Error /messages:', error);
    return res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
}
