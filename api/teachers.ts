
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import {
  applyStrictCors,
  getClientIp,
  normalizePhoneDigits,
  isLoginCoolingDown,
  recordLoginFailure,
  clearLoginFailures,
  BRUTE_FORCE_BANGLA_MSG,
} from '../lib/api-security.js';
import * as crypto from 'crypto';

const supabase = getSupabaseAdmin();

const CALLER_AUTH_CACHE_MAX_ENTRIES = 500;
const CALLER_AUTH_CACHE_TTL_MS = 45 * 1000; // 45 seconds

interface CachedTeacherCallerAuth {
  callerProfile: any;
  callerInst: any;
  callerTeacher: any;
  expiresAt: number;
}

const callerAuthCache = new Map<string, CachedTeacherCallerAuth>();

function setCallerAuthCache(userId: string, entry: CachedTeacherCallerAuth): void {
  if (callerAuthCache.has(userId)) {
    callerAuthCache.delete(userId);
  } else if (callerAuthCache.size >= CALLER_AUTH_CACHE_MAX_ENTRIES) {
    const oldestKey = callerAuthCache.keys().next().value;
    if (oldestKey !== undefined) callerAuthCache.delete(oldestKey);
  }
  callerAuthCache.set(userId, entry);
}

async function getCallerAuthCached(userId: string): Promise<{ callerProfile: any; callerInst: any; callerTeacher: any }> {
  const now = Date.now();
  const cached = callerAuthCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return {
      callerProfile: cached.callerProfile,
      callerInst: cached.callerInst,
      callerTeacher: cached.callerTeacher
    };
  }
  const [{ data: callerProfile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
    supabase.from('profiles').select('id, role, institution_id, permissions').eq('id', userId).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin').eq('id', userId).maybeSingle(),
    supabase.from('teachers').select('id, institution_id').eq('id', userId).maybeSingle()
  ]);
  setCallerAuthCache(userId, {
    callerProfile,
    callerInst,
    callerTeacher,
    expiresAt: now + CALLER_AUTH_CACHE_TTL_MS
  });
  return { callerProfile, callerInst, callerTeacher };
}

async function getInstitutionConfigCached(institutionId: string, reqCache: Map<string, { exists: boolean; config: Record<string, any> }>): Promise<{ exists: boolean; config: Record<string, any> }> {
  const cached = reqCache.get(institutionId);
  if (cached) return cached;
  const { data: inst } = await supabase
    .from('institutions')
    .select('id, config_json')
    .eq('id', institutionId)
    .maybeSingle();
  const result = {
    exists: Boolean(inst),
    config: parseJsonSafe(inst?.config_json)
  };
  reqCache.set(institutionId, result);
  return result;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_FILTER_RE = /^\d{4}(-\d{2})?(-\d{2})?$/;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (val: unknown): val is string => typeof val === 'string' && UUID_RE.test(val.trim());

function parseJsonSafe(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

function sanitizeSessionId(raw: any): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (!SESSION_ID_RE.test(clean) || FORBIDDEN_KEYS.has(clean)) return null;
  return clean;
}

const TIME_HHMM_RE = /^\d{2}:\d{2}$/;

function sanitizeSessionsList(raw: any): Array<{ id: string; name: string; start_time?: string }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Array<{ id: string; name: string; start_time?: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = sanitizeSessionId(item.id);
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 40) : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const rawStart = typeof item.start_time === 'string' ? item.start_time.trim() : '';
    const entry: { id: string; name: string; start_time?: string } = { id, name };
    if (rawStart && TIME_HHMM_RE.test(rawStart)) {
      entry.start_time = rawStart;
    }
    out.push(entry);
    if (out.length >= 10) break;
  }
  return out;
}

function sanitizeAssignedSessions(raw: any): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    const clean = sanitizeSessionId(v);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function sanitizeTeacherAssignedMap(raw: any, validSessionIds?: Set<string>): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  Object.keys(raw).forEach((tid) => {
    const cleanTid = String(tid || '').trim();
    if (!cleanTid || FORBIDDEN_KEYS.has(cleanTid)) return;
    const list = sanitizeAssignedSessions(raw[tid]).filter((sid) =>
      validSessionIds && validSessionIds.size > 0 ? validSessionIds.has(sid) : true
    );
    if (list.length > 0) {
      out[cleanTid] = list;
    }
  });
  return out;
}

function extractAttendanceStatus(raw: any): string | null {
  if (!raw) return null;
  const st = typeof raw === 'string' ? raw : typeof raw === 'object' ? raw.status : null;
  if (typeof st !== 'string') return null;
  const lower = st.trim().toLowerCase();
  if (['present', 'late', 'absent', 'leave', 'half_day', 'holiday'].includes(lower)) return lower;
  return null;
}

async function authorizeInstitutionCaller(
  req: any,
  targetInstitutionId: string,
  reqInstConfigCache?: Map<string, { exists: boolean; config: Record<string, any> }>
): Promise<{ ok: boolean; status: number; error?: string }> {
  const authHeader = req.headers.authorization;
  if (!authHeader) return { ok: false, status: 401, error: 'Unauthorized: Missing token' };
  const token = String(authHeader).replace('Bearer ', '').trim();
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'Unauthorized: Missing token' };
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { ok: false, status: 401, error: 'Unauthorized: Invalid token' };
  }
  const caller = userData.user;

  const [{ callerProfile, callerInst }, targetInstResult] = await Promise.all([
    getCallerAuthCached(caller.id),
    reqInstConfigCache
      ? getInstitutionConfigCached(targetInstitutionId, reqInstConfigCache)
      : supabase.from('institutions').select('id, config_json').eq('id', targetInstitutionId).maybeSingle().then(({ data }) => ({
          exists: Boolean(data),
          config: parseJsonSafe(data?.config_json)
        }))
  ]);

  if (!targetInstResult.exists) return { ok: false, status: 404, error: 'Institution not found' };

  const targetConfig = targetInstResult.config;
  const targetParentId = targetConfig?.parent_institution_id || null;
  const callerRole = (callerProfile?.role || caller.app_metadata?.role || '').toString().toLowerCase();
  const isSuperAdmin = callerRole === 'super_admin' || callerRole === 'manager' || !!callerInst?.is_super_admin;
  const callerInstIds = new Set([caller.id, callerProfile?.institution_id].filter(Boolean));
  const isDirectInst = callerInstIds.has(targetInstitutionId);
  const isParentInst = Boolean(targetParentId && callerInstIds.has(targetParentId));

  if (isSuperAdmin) return { ok: true, status: 200 };
  if (isDirectInst || isParentInst) {
    if (callerRole === 'teacher') {
      const perms = parseJsonSafe(callerProfile?.permissions);
      if (perms?.can_manage_teachers || perms?.can_manage_attendance || perms?.can_manage_settings) {
        return { ok: true, status: 200 };
      }
      return { ok: false, status: 403, error: 'Forbidden: Insufficient permissions' };
    }
    return { ok: true, status: 200 };
  }
  return { ok: false, status: 403, error: 'Forbidden: Not authorized for this institution' };
}

export default async function handler(req, res) {
  applyStrictCors(req, res, 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  let pathname = url.pathname;
  if (pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  
  // More robust action detection for Vercel rewrites
  let action = url.searchParams.get('action') || (req.query?.action as string);
  
  if (!action) {
    const parts = pathname.split('/');
    action = parts.pop();
    // Handle cases where action might be 'teachers' or 'teachers.ts' due to rewrites
    if (action === 'teachers' || action === 'teachers.ts' || !action) {
      action = (req.headers['x-original-action'] as string) || 'list';
    }
  }

  console.log(`Teachers API: ${req.method} ${pathname} (action: ${action})`);

  try {
    
    // Ensure body is parsed if it's a string (Vercel usually does this, but just in case)
    if (req.body && typeof req.body === 'string' && req.body.trim().startsWith('{')) {
      try {
        req.body = JSON.parse(req.body);
      } catch (e) {
        console.warn('Failed to parse req.body as JSON:', e);
      }
    }
    
    const body = req.body || {};
    if (action === 'login' && req.method === 'POST') {
      const { mobile, password } = body;
      if (!mobile || !password) {
        return res.status(400).json({ error: 'Mobile and password are required' });
      }

      const clientIp = getClientIp(req);
      const cleanMobile = String(mobile || '').trim();
      const normMobileKey = normalizePhoneDigits(cleanMobile).slice(-10) || cleanMobile.toLowerCase();

      const cooldown = isLoginCoolingDown(clientIp, normMobileKey, 'teacher_login');
      if (cooldown.blocked) {
        return res.status(429).json({ error: BRUTE_FORCE_BANGLA_MSG });
      }

      const passwordHash = crypto.createHash('sha256').update(String(password).trim()).digest('hex');

      const { data: teacher, error } = await supabase.rpc('check_teacher_login', { 
        p_mobile: cleanMobile, 
        p_password_hash: passwordHash 
      });

      if (error) throw error;
      if (!teacher || teacher.length === 0) {
        const failState = recordLoginFailure(clientIp, normMobileKey, 'teacher_login');
        if (failState.blocked) {
          return res.status(429).json({ error: BRUTE_FORCE_BANGLA_MSG });
        }
        return res.status(401).json({ error: 'Invalid mobile number or password' });
      }

      clearLoginFailures(clientIp, normMobileKey, 'teacher_login');
      const teacherData = teacher[0];
      let parsedPermissions = teacherData.permissions || {};
      if (typeof teacherData.permissions === 'string') {
        try {
          parsedPermissions = JSON.parse(teacherData.permissions);
        } catch (e) {
          console.error('Failed to parse permissions for teacher login', teacherData.id, teacherData.permissions);
          parsedPermissions = {};
        }
      }
      
      // Generate deterministic auth credentials using a server-side secret HMAC
      const authEmail = `t_${teacherData.id}@deenora.local`;
      const teacherSecret = process.env.TEACHER_AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_URL || '';
      const authPassword = crypto.createHmac('sha256', teacherSecret).update(String(teacherData.id)).digest('hex').substring(0, 24) + 'Aa1!';
      
      // Ensure Supabase Auth user exists with the same ID
      const { data: existingUser, error: getUserError } = await supabase.auth.admin.getUserById(teacherData.id);
      
      if (getUserError || !existingUser?.user) {
        const { error: createError } = await supabase.auth.admin.createUser({
          id: teacherData.id,
          email: authEmail,
          password: authPassword,
          email_confirm: true,
          user_metadata: { role: 'teacher' }
        });
        if (createError && !createError.message.includes('already exists')) {
          console.error('Failed to create auth user for teacher:', createError);
        }
      } else {
        // Update password just in case
        await supabase.auth.admin.updateUserById(teacherData.id, { password: authPassword });
      }
      
      // Upsert profile to ensure RLS works
      await supabase.from('profiles').upsert({
        id: teacherData.id,
        institution_id: teacherData.institution_id,
        full_name: teacherData.teacher_name,
        role: 'teacher',
        permissions: parsedPermissions,
        is_active: teacherData.is_active
      });

      await supabase.from('teachers').update({ last_login_at: new Date().toISOString() }).eq('id', teacherData.id);
      callerAuthCache.delete(teacherData.id);
      
      return res.status(200).json({ 
        user: {
          id: teacherData.id,
          role: 'teacher',
          name: teacherData.teacher_name,
          institute_id: teacherData.institution_id,
          designation: teacherData.designation,
          photo_url: teacherData.photo_url,
          permissions: parsedPermissions
        },
        auth: {
          email: authEmail,
          password: authPassword
        }
      });
    }

    if (action === 'list' && req.method === 'GET') {
      const institute_id = String(req.query.institute_id || url.searchParams.get('institute_id') || '').trim();
      if (!isUuid(institute_id)) return res.status(400).json({ error: 'Valid Institute ID is required' });
      const { data: teachers, error } = await supabase.from('teachers').select('*').eq('institution_id', institute_id).order('created_at', { ascending: false });
      if (error) throw error;
      if (teachers && teachers.length > 0) {
        console.log('Teacher keys:', Object.keys(teachers[0]));
      }
      const formattedTeachers = (teachers || []).map(t => {
        let parsedPermissions = t.permissions || {};
        if (typeof t.permissions === 'string') {
          try {
            parsedPermissions = JSON.parse(t.permissions);
          } catch (e) {
            console.error('Failed to parse permissions for teacher list', t.id, t.permissions);
            parsedPermissions = {};
          }
        }
        return {
          ...t,
          name: t.teacher_name,
          phone: t.mobile,
          pin: parsedPermissions.raw_password,
          qualification: parsedPermissions.qualification || t.qualification || "",
          address: parsedPermissions.address || t.address || "",
          join_date: parsedPermissions.join_date || t.join_date || "",
          leave_date: parsedPermissions.leave_date || t.leave_date || "",
          sort_order: parsedPermissions.sort_order ?? t.sort_order ?? 0,
          teacher_id_number: parsedPermissions.teacher_id_number || t.teacher_id_number || t.teacher_id || "",
          biometric_id: parsedPermissions.biometric_id || t.biometric_id || "",
          father_name: parsedPermissions.father_name || t.father_name || "",
          mother_name: parsedPermissions.mother_name || t.mother_name || "",
          date_of_birth: parsedPermissions.date_of_birth || t.date_of_birth || "",
          blood_group: parsedPermissions.blood_group || t.blood_group || "",
          nid_number: parsedPermissions.nid_number || t.nid_number || "",
          gender: parsedPermissions.gender || t.gender || "",
          email: parsedPermissions.email || t.email || "",
          emergency_phone: parsedPermissions.emergency_phone || t.emergency_phone || "",
          salary_type: t.salary_type === 'per_class' ? 'per_class' : 'monthly',
          per_class_rate: t.per_class_rate != null ? Number(t.per_class_rate) : 0,
          permissions: parsedPermissions
        };
      });
      return res.status(200).json({ teachers: formattedTeachers });
    }

    if (action === 'create' && req.method === 'POST') {
      const {
        institute_id, name, phone, pin, designation, qualification, basic_salary, salary_type, per_class_rate,
        photo_url, permissions, address, join_date, leave_date, sort_order, teacher_id_number, biometric_id,
        father_name, mother_name, date_of_birth, blood_group, nid_number, gender, email, emergency_phone
      } = body;
      if (!isUuid(institute_id) || !name || !phone || !pin) return res.status(400).json({ error: 'Required fields missing or invalid institute_id' });
      
      const normalizedSalaryType = salary_type === 'per_class' ? 'per_class' : 'monthly';
      const parsedPerClassRate = per_class_rate !== undefined && per_class_rate !== null && per_class_rate !== ''
        ? Math.max(0, Number(per_class_rate) || 0)
        : 0;
      console.log('Creating teacher:', { institute_id, name, phone, basic_salary, salary_type: normalizedSalaryType, per_class_rate: parsedPerClassRate });

      const passwordHash = crypto.createHash('sha256').update(pin).digest('hex');
      const cleanQualification = qualification ? String(qualification).trim() : "";
      const cleanFatherName = father_name ? String(father_name).trim() : "";
      const cleanMotherName = mother_name ? String(mother_name).trim() : "";
      const cleanDateOfBirth = date_of_birth ? String(date_of_birth).trim() : "";
      const cleanBloodGroup = blood_group ? String(blood_group).trim() : "";
      const cleanNidNumber = nid_number ? String(nid_number).trim() : "";
      const cleanGender = gender ? String(gender).trim() : "";
      const cleanEmail = email ? String(email).trim() : "";
      const cleanEmergencyPhone = emergency_phone ? String(emergency_phone).trim() : "";

      const finalPermissions: Record<string, any> = {
        ...permissions,
        qualification: cleanQualification,
        address,
        join_date,
        leave_date,
        sort_order,
        teacher_id_number: teacher_id_number ? String(teacher_id_number).trim() : "",
        biometric_id: biometric_id ? String(biometric_id).trim() : "",
        father_name: cleanFatherName,
        mother_name: cleanMotherName,
        date_of_birth: cleanDateOfBirth,
        blood_group: cleanBloodGroup,
        nid_number: cleanNidNumber,
        gender: cleanGender,
        email: cleanEmail,
        emergency_phone: cleanEmergencyPhone,
        raw_password: pin
      };
      if (Array.isArray(permissions?.assigned_sessions)) {
        finalPermissions.assigned_sessions = sanitizeAssignedSessions(permissions.assigned_sessions);
      }

      const { data: teacher, error: teacherError } = await supabase.from('teachers').insert({
        institution_id: institute_id,
        teacher_name: name,
        mobile: phone,
        password_hash: passwordHash,
        designation,
        basic_salary: basic_salary ? Number(basic_salary) : null,
        salary_type: normalizedSalaryType,
        per_class_rate: parsedPerClassRate,
        photo_url,
        permissions: finalPermissions || {},
        is_active: true
      }).select().single();
      if (teacherError) throw teacherError;

      // Sync teacher_assigned_sessions inside institution config_json if provided
      if (Array.isArray(permissions?.assigned_sessions) && teacher?.id && !FORBIDDEN_KEYS.has(String(teacher.id))) {
        try {
          const { data: instRow } = await supabase.from('institutions').select('config_json').eq('id', institute_id).maybeSingle();
          const instCfg = { ...parseJsonSafe(instRow?.config_json) };
          const assignedMap = sanitizeTeacherAssignedMap(instCfg.teacher_assigned_sessions);
          if (finalPermissions.assigned_sessions.length > 0) {
            assignedMap[String(teacher.id)] = finalPermissions.assigned_sessions;
          } else {
            delete assignedMap[String(teacher.id)];
          }
          instCfg.teacher_assigned_sessions = assignedMap;
          await supabase.from('institutions').update({ config_json: instCfg }).eq('id', institute_id);
        } catch (syncErr) {
          console.warn('Non-fatal: failed to sync teacher_assigned_sessions on create:', syncErr);
        }
      }

      return res.status(201).json({ success: true, teacher: {
        ...teacher,
        name: teacher.teacher_name,
        phone: teacher.mobile,
        qualification: cleanQualification,
        address,
        join_date,
        salary_type: teacher.salary_type === 'per_class' ? 'per_class' : 'monthly',
        per_class_rate: teacher.per_class_rate != null ? Number(teacher.per_class_rate) : 0,
        teacher_id_number: teacher_id_number ? String(teacher_id_number).trim() : "",
        biometric_id: biometric_id ? String(biometric_id).trim() : "",
        father_name: cleanFatherName,
        mother_name: cleanMotherName,
        date_of_birth: cleanDateOfBirth,
        blood_group: cleanBloodGroup,
        nid_number: cleanNidNumber,
        gender: cleanGender,
        email: cleanEmail,
        emergency_phone: cleanEmergencyPhone,
        permissions: finalPermissions
      }});
    }

    if (action === 'update-pin' && req.method === 'POST') {
      const { id, pin } = body;
      if (!isUuid(id) || !pin) return res.status(400).json({ error: 'Valid ID and pin are required' });
      
      const { data: currentTeacher } = await supabase.from('teachers').select('permissions').eq('id', id).single();
      const currentPermissions = currentTeacher?.permissions || {};
      let parsedPermissions: any = {};
      if (typeof currentPermissions === 'string') {
        try { parsedPermissions = JSON.parse(currentPermissions); } catch(e) {}
      } else {
        parsedPermissions = { ...currentPermissions };
      }
      parsedPermissions.raw_password = pin;

      const passwordHash = crypto.createHash('sha256').update(pin).digest('hex');
      const { error: teacherError } = await supabase.from('teachers').update({ 
        password_hash: passwordHash,
        permissions: parsedPermissions 
      }).eq('id', id);
      if (teacherError) throw teacherError;
      
      return res.status(200).json({ success: true });
    }

    if ((action === 'attendance' || action === 'get-attendance') && req.method === 'GET') {
      const institute_id = String(req.query.institute_id || url.searchParams.get('institute_id') || '').trim();
      const date = String(req.query.date || url.searchParams.get('date') || '').trim();
      const rawSession = req.query.session || url.searchParams.get('session') || '';
      const session = rawSession ? String(rawSession).trim() : '';
      if (!isUuid(institute_id) || !date) return res.status(400).json({ error: 'Valid Institute ID and date are required' });
      if (!DATE_RE.test(date)) return res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD)' });
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = parseJsonSafe(instData.config_json);
      const configuredSessions = sanitizeSessionsList(config.teacher_attendance_sessions);
      const multiSessionEnabled = Boolean(config.teacher_multi_session_enabled);
      const teacherAssignedSessions = sanitizeTeacherAssignedMap(config.teacher_assigned_sessions);
      const allSessionsForDate =
        config.teacher_attendance_by_session && typeof config.teacher_attendance_by_session[date] === 'object'
          ? config.teacher_attendance_by_session[date]
          : {};

      let attendanceData: Record<string, any> = {};
      if (session && session !== 'default') {
        const cleanSession = sanitizeSessionId(session);
        if (!cleanSession) return res.status(400).json({ error: 'Invalid session ID' });
        attendanceData = allSessionsForDate?.[cleanSession] || {};
      } else {
        attendanceData = config.teacher_attendance?.[date] || {};
      }
      
      return res.status(200).json({
        attendance: attendanceData,
        all_sessions_for_date: allSessionsForDate,
        configured_sessions: configuredSessions,
        teacher_multi_session_enabled: multiSessionEnabled,
        teacher_assigned_sessions: teacherAssignedSessions
      });
    }

    if (action === 'save-attendance' && req.method === 'POST') {
      const { institute_id, date, attendance, session } = body;
      if (!isUuid(institute_id) || !date || !attendance || typeof attendance !== 'object' || Array.isArray(attendance)) {
        return res.status(400).json({ error: 'Missing or invalid required fields' });
      }
      const cleanDate = String(date).trim();
      if (!DATE_RE.test(cleanDate)) {
        return res.status(400).json({ error: 'Invalid date format (expected YYYY-MM-DD)' });
      }
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = { ...parseJsonSafe(instData.config_json) };
      if (!config.teacher_attendance || typeof config.teacher_attendance !== 'object') {
        config.teacher_attendance = {};
      }

      const rawSession = session !== undefined && session !== null ? String(session).trim() : '';
      if (rawSession && rawSession !== 'default') {
        const cleanSession = sanitizeSessionId(rawSession);
        if (!cleanSession) {
          return res.status(400).json({ error: 'Invalid session ID' });
        }

        const bySessionAll =
          config.teacher_attendance_by_session && typeof config.teacher_attendance_by_session === 'object'
            ? { ...config.teacher_attendance_by_session }
            : {};
        const daySessions =
          bySessionAll[cleanDate] && typeof bySessionAll[cleanDate] === 'object'
            ? { ...bySessionAll[cleanDate] }
            : {};

        // Sanitize incoming session attendance map against forbidden keys
        const cleanAttMap: Record<string, any> = {};
        Object.keys(attendance).forEach((tid) => {
          if (FORBIDDEN_KEYS.has(tid)) return;
          cleanAttMap[tid] = attendance[tid];
        });

        daySessions[cleanSession] = cleanAttMap;
        bySessionAll[cleanDate] = daySessions;
        config.teacher_attendance_by_session = bySessionAll;

        // Compute daily summary rollup into config.teacher_attendance[date][teacherId]
        const { data: instTeachers } = await supabase
          .from('teachers')
          .select('id, permissions')
          .eq('institution_id', institute_id);

        const configAssignedMap = sanitizeTeacherAssignedMap(config.teacher_assigned_sessions);
        const teacherAssignedMap = new Map<string, string[]>();
        (instTeachers || []).forEach((t: any) => {
          const tid = String(t.id);
          if (Object.prototype.hasOwnProperty.call(configAssignedMap, tid)) {
            teacherAssignedMap.set(tid, configAssignedMap[tid]);
          } else {
            const perms = parseJsonSafe(t.permissions);
            teacherAssignedMap.set(tid, sanitizeAssignedSessions(perms?.assigned_sessions));
          }
        });
        Object.keys(configAssignedMap).forEach((tid) => {
          if (!teacherAssignedMap.has(tid)) {
            teacherAssignedMap.set(tid, configAssignedMap[tid]);
          }
        });

        const existingRollupDay =
          config.teacher_attendance[cleanDate] && typeof config.teacher_attendance[cleanDate] === 'object'
            ? { ...config.teacher_attendance[cleanDate] }
            : {};

        const allTeacherIds = new Set<string>(Object.keys(existingRollupDay));
        Object.keys(daySessions).forEach((sKey) => {
          const sMap = daySessions[sKey];
          if (sMap && typeof sMap === 'object') {
            Object.keys(sMap).forEach((tid) => {
              if (!FORBIDDEN_KEYS.has(tid)) allTeacherIds.add(tid);
            });
          }
        });

        const configuredSessionIds = sanitizeSessionsList(config.teacher_attendance_sessions).map((s) => s.id);

        allTeacherIds.forEach((tid) => {
          const entries: Array<{ status: string; raw: any }> = [];
          Object.keys(daySessions).forEach((sKey) => {
            const val = daySessions[sKey]?.[tid];
            const st = extractAttendanceStatus(val);
            if (st) entries.push({ status: st, raw: val });
          });
          if (entries.length === 0) return;

          const assigned = teacherAssignedMap.get(tid) || [];
          const expectedSessionIds = assigned.length > 0 ? assigned : configuredSessionIds;

          const presentEntry = entries.find((e) => e.status === 'present');
          const lateEntry = entries.find((e) => e.status === 'late');
          const halfDayEntry = entries.find((e) => e.status === 'half_day');
          const allHoliday = entries.every((e) => e.status === 'holiday');
          const allLeave = entries.every((e) => e.status === 'leave');
          const allAbsent = entries.every((e) => e.status === 'absent');

          if (presentEntry) {
            existingRollupDay[tid] = 'present';
          } else if (lateEntry) {
            existingRollupDay[tid] = typeof lateEntry.raw === 'object' && lateEntry.raw !== null ? lateEntry.raw : 'late';
          } else if (halfDayEntry) {
            existingRollupDay[tid] = 'half_day';
          } else if (allHoliday) {
            existingRollupDay[tid] = 'holiday';
          } else if (allLeave && (expectedSessionIds.length === 0 || entries.length >= expectedSessionIds.length || entries.every((e) => e.status === 'leave'))) {
            existingRollupDay[tid] = 'leave';
          } else if (allAbsent) {
            existingRollupDay[tid] = 'absent';
          } else if (entries.some((e) => e.status === 'leave') && !entries.some((e) => e.status === 'absent')) {
            existingRollupDay[tid] = 'leave';
          } else {
            existingRollupDay[tid] = 'absent';
          }
        });

        config.teacher_attendance[cleanDate] = existingRollupDay;
      } else {
        const cleanAttMap: Record<string, any> = {};
        Object.keys(attendance).forEach((tid) => {
          if (FORBIDDEN_KEYS.has(tid)) return;
          cleanAttMap[tid] = attendance[tid];
        });
        config.teacher_attendance[cleanDate] = cleanAttMap;
      }
      
      const { error: updateError } = await supabase.from('institutions').update({ config_json: config }).eq('id', institute_id);
      if (updateError) throw updateError;
      
      return res.status(200).json({
        success: true,
        all_sessions_for_date: config.teacher_attendance_by_session?.[cleanDate] || {},
        daily_rollup: config.teacher_attendance?.[cleanDate] || {}
      });
    }

    if (action === 'save-teacher-sessions' && req.method === 'POST') {
      const { institute_id, sessions, enabled, teacher_assigned_sessions, attendance_settings } = body;
      if (!isUuid(institute_id)) return res.status(400).json({ error: 'Valid Institute ID is required' });

      const authCheck = await authorizeInstitutionCaller(req, String(institute_id));
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const cleanSessions = sanitizeSessionsList(sessions);
      const nextEnabled = Boolean(enabled);
      const validSessionIds = new Set(cleanSessions.map((s) => s.id));

      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;

      const existingConfig = parseJsonSafe(instData.config_json);
      const updatedConfig: Record<string, any> = {
        ...existingConfig,
        teacher_attendance_sessions: cleanSessions,
        teacher_multi_session_enabled: nextEnabled && cleanSessions.length > 0
      };

      if (teacher_assigned_sessions && typeof teacher_assigned_sessions === 'object' && !Array.isArray(teacher_assigned_sessions)) {
        updatedConfig.teacher_assigned_sessions = sanitizeTeacherAssignedMap(teacher_assigned_sessions, validSessionIds);
      }

      if (attendance_settings && typeof attendance_settings === 'object' && !Array.isArray(attendance_settings)) {
        const existingAtt = parseJsonSafe(existingConfig.attendance_settings);
        const nextAtt = { ...existingAtt };
        if (typeof attendance_settings.teacher_start_time === 'string' && TIME_HHMM_RE.test(attendance_settings.teacher_start_time.trim())) {
          nextAtt.teacher_start_time = attendance_settings.teacher_start_time.trim();
        }
        if (typeof attendance_settings.teacher_end_time === 'string' && TIME_HHMM_RE.test(attendance_settings.teacher_end_time.trim())) {
          nextAtt.teacher_end_time = attendance_settings.teacher_end_time.trim();
        }
        if (attendance_settings.teacher_late_grace_minutes !== undefined) {
          const grace = Number(attendance_settings.teacher_late_grace_minutes);
          if (!Number.isNaN(grace) && grace >= 0 && grace <= 180) {
            nextAtt.teacher_late_grace_minutes = Math.floor(grace);
          }
        }
        updatedConfig.attendance_settings = nextAtt;
      }

      const { error: updateError } = await supabase.from('institutions').update({ config_json: updatedConfig }).eq('id', institute_id);
      if (updateError) throw updateError;

      return res.status(200).json({
        success: true,
        teacher_attendance_sessions: updatedConfig.teacher_attendance_sessions,
        teacher_multi_session_enabled: updatedConfig.teacher_multi_session_enabled,
        teacher_assigned_sessions: sanitizeTeacherAssignedMap(updatedConfig.teacher_assigned_sessions),
        attendance_settings: updatedConfig.attendance_settings || {}
      });
    }

    if (action === 'attendance-report' && req.method === 'GET') {
      const institute_id = String(req.query.institute_id || url.searchParams.get('institute_id') || '').trim();
      const month = String(req.query.month || url.searchParams.get('month') || '').trim(); // YYYY-MM or YYYY-MM-DD or YYYY
      if (!isUuid(institute_id)) return res.status(400).json({ error: 'Valid Institute ID is required' });
      if (month && !MONTH_FILTER_RE.test(month)) {
        return res.status(400).json({ error: 'Invalid month filter format' });
      }
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = parseJsonSafe(instData.config_json);
      const allAttendance = config.teacher_attendance && typeof config.teacher_attendance === 'object' ? config.teacher_attendance : {};
      const allSessionAttendance = config.teacher_attendance_by_session && typeof config.teacher_attendance_by_session === 'object' ? config.teacher_attendance_by_session : {};
      const configuredSessions = sanitizeSessionsList(config.teacher_attendance_sessions);
      const multiSessionEnabled = Boolean(config.teacher_multi_session_enabled);
      const teacherAssignedSessions = sanitizeTeacherAssignedMap(config.teacher_assigned_sessions);
      
      // Filter by month/date/year if provided
      let result: Record<string, any> = allAttendance;
      let sessionResult: Record<string, any> = allSessionAttendance;
      if (month) {
        result = {};
        Object.keys(allAttendance).forEach(date => {
          if (date.startsWith(month)) {
            result[date] = allAttendance[date];
          }
        });
        sessionResult = {};
        Object.keys(allSessionAttendance).forEach(date => {
          if (date.startsWith(month)) {
            sessionResult[date] = allSessionAttendance[date];
          }
        });
      }
      
      return res.status(200).json({
        report: result,
        session_report: sessionResult,
        configured_sessions: configuredSessions,
        teacher_multi_session_enabled: multiSessionEnabled,
        teacher_assigned_sessions: teacherAssignedSessions
      });
    }

    if (action === 'update' && req.method === 'PUT') {
      const {
        id, name, phone, pin, designation, qualification, basic_salary, salary_type, per_class_rate,
        photo_url, is_active, permissions, address, join_date, leave_date, sort_order, teacher_id_number, biometric_id,
        father_name, mother_name, date_of_birth, blood_group, nid_number, gender, email, emergency_phone
      } = body;
      if (!isUuid(id)) return res.status(400).json({ error: 'Valid Teacher ID is required' });
      
      const resolveOptString = (val: any, permVal: any) =>
        val !== undefined ? String(val ?? "").trim() : (typeof permVal === 'string' ? permVal.trim() : "");

      const cleanQualification = resolveOptString(qualification, permissions?.qualification);
      const cleanFatherName = resolveOptString(father_name, permissions?.father_name);
      const cleanMotherName = resolveOptString(mother_name, permissions?.mother_name);
      const cleanDateOfBirth = resolveOptString(date_of_birth, permissions?.date_of_birth);
      const cleanBloodGroup = resolveOptString(blood_group, permissions?.blood_group);
      const cleanNidNumber = resolveOptString(nid_number, permissions?.nid_number);
      const cleanGender = resolveOptString(gender, permissions?.gender);
      const cleanEmail = resolveOptString(email, permissions?.email);
      const cleanEmergencyPhone = resolveOptString(emergency_phone, permissions?.emergency_phone);

      const finalPermissions: Record<string, any> = {
        ...permissions,
        qualification: cleanQualification,
        address,
        join_date,
        leave_date,
        sort_order,
        teacher_id_number: teacher_id_number !== undefined ? String(teacher_id_number).trim() : (permissions?.teacher_id_number || ""),
        biometric_id: biometric_id !== undefined ? String(biometric_id).trim() : (permissions?.biometric_id || ""),
        father_name: cleanFatherName,
        mother_name: cleanMotherName,
        date_of_birth: cleanDateOfBirth,
        blood_group: cleanBloodGroup,
        nid_number: cleanNidNumber,
        gender: cleanGender,
        email: cleanEmail,
        emergency_phone: cleanEmergencyPhone
      };
      if (Array.isArray(permissions?.assigned_sessions)) {
        finalPermissions.assigned_sessions = sanitizeAssignedSessions(permissions.assigned_sessions);
      }
      if (pin) {
        finalPermissions.raw_password = pin;
      }

      const updateData: any = { teacher_name: name, mobile: phone, designation, basic_salary: basic_salary ? Number(basic_salary) : null, is_active, permissions: finalPermissions };
      if (salary_type !== undefined) {
        updateData.salary_type = salary_type === 'per_class' ? 'per_class' : 'monthly';
      }
      if (per_class_rate !== undefined) {
        updateData.per_class_rate = per_class_rate !== null && per_class_rate !== ''
          ? Math.max(0, Number(per_class_rate) || 0)
          : 0;
      }
      if (photo_url !== undefined) {
        updateData.photo_url = photo_url;
      }
      if (pin) {
        updateData.password_hash = crypto.createHash('sha256').update(pin).digest('hex');
      }

      // Run database updates in parallel to improve performance
      const [teacherResult, profileResult] = await Promise.all([
        supabase.from('teachers').update(updateData).eq('id', id),
        supabase.from('profiles').update({
          full_name: name,
          role: 'teacher',
          permissions: finalPermissions,
          is_active: is_active ?? true
        }).eq('id', id)
      ]);

      if (teacherResult.error) throw teacherResult.error;
      if (profileResult.error) throw profileResult.error;
      callerAuthCache.delete(String(id));

      // Sync teacher_assigned_sessions inside institution config_json if assigned_sessions was sent
      if (Array.isArray(permissions?.assigned_sessions) && !FORBIDDEN_KEYS.has(String(id))) {
        try {
          const { data: teacherRow } = await supabase.from('teachers').select('institution_id').eq('id', id).maybeSingle();
          const instId = teacherRow?.institution_id;
          if (instId) {
            const { data: instRow } = await supabase.from('institutions').select('config_json').eq('id', instId).maybeSingle();
            const instCfg = { ...parseJsonSafe(instRow?.config_json) };
            const assignedMap = sanitizeTeacherAssignedMap(instCfg.teacher_assigned_sessions);
            if (finalPermissions.assigned_sessions.length > 0) {
              assignedMap[String(id)] = finalPermissions.assigned_sessions;
            } else {
              delete assignedMap[String(id)];
            }
            instCfg.teacher_assigned_sessions = assignedMap;
            await supabase.from('institutions').update({ config_json: instCfg }).eq('id', instId);
          }
        } catch (syncErr) {
          console.warn('Non-fatal: failed to sync teacher_assigned_sessions on update:', syncErr);
        }
      }

      return res.status(200).json({
        success: true,
        qualification: finalPermissions.qualification || "",
        teacher_id_number: finalPermissions.teacher_id_number || "",
        biometric_id: finalPermissions.biometric_id || "",
        father_name: finalPermissions.father_name || "",
        mother_name: finalPermissions.mother_name || "",
        date_of_birth: finalPermissions.date_of_birth || "",
        blood_group: finalPermissions.blood_group || "",
        nid_number: finalPermissions.nid_number || "",
        gender: finalPermissions.gender || "",
        email: finalPermissions.email || "",
        emergency_phone: finalPermissions.emergency_phone || ""
      });
    }

    if (action === 'delete' && req.method === 'DELETE') {
      const id = String(req.query.id || url.searchParams.get('id') || body?.id || '').trim();
      if (!isUuid(id)) return res.status(400).json({ error: 'Valid Teacher ID is required' });
      
      console.log('Deleting teacher:', id);
      
      // Cleanup database records in parallel to improve performance
      const [teacherResult, profileResult, permResult] = await Promise.all([
        supabase.from('teachers').delete().eq('id', id),
        supabase.from('profiles').delete().eq('id', id),
        supabase.from('teacher_permissions').delete().eq('teacher_id', id)
      ]);

      if (teacherResult.error) throw teacherResult.error;
      callerAuthCache.delete(id);
      
      // Delete auth user
      try {
        const { error: authError } = await supabase.auth.admin.deleteUser(id);
        if (authError && !authError.message.includes('User not found') && !authError.message.includes('user not found')) {
          console.warn('Failed to delete auth user:', authError.message);
        }
      } catch (e: any) {
        if (e?.message && !e.message.includes('User not found') && !e.message.includes('user not found')) {
          console.warn('Error deleting auth user:', e);
        }
      }
      
      return res.status(200).json({ success: true });
    }

    if (action === 'update-photo' && req.method === 'POST') {
      const authHeader = req.headers.authorization;
      if (!authHeader) return res.status(401).json({ error: 'Unauthorized: Missing token' });
      const token = authHeader.replace('Bearer ', '').trim();
      if (!token || token === 'undefined' || token === 'null') {
        return res.status(401).json({ error: 'Unauthorized: Missing token' });
      }

      const { data: userData, error: userErr } = await supabase.auth.getUser(token);
      if (userErr || !userData?.user) {
        return res.status(401).json({ error: 'Unauthorized: Invalid token' });
      }
      const caller = userData.user;

      const teacherId = body.id || body.teacher_id;
      const { imageBase64, contentType, photo_url } = body;
      if (!teacherId) {
        return res.status(400).json({ error: 'Teacher ID is required' });
      }
      if (!imageBase64 && !photo_url) {
        return res.status(400).json({ error: 'Image data or photo_url is required' });
      }

      const { data: targetTeacher, error: fetchTeacherErr } = await supabase
        .from('teachers')
        .select('id, institution_id, photo_url')
        .eq('id', teacherId)
        .single();

      if (fetchTeacherErr || !targetTeacher) {
        return res.status(404).json({ error: 'Teacher not found' });
      }

      const reqInstConfigCache = new Map<string, { exists: boolean; config: Record<string, any> }>();
      const [{ callerProfile, callerInst }, teacherInstResult] = await Promise.all([
        getCallerAuthCached(caller.id),
        getInstitutionConfigCached(targetTeacher.institution_id, reqInstConfigCache)
      ]);

      const teacherInstConfig = teacherInstResult.config || {};
      const teacherParentId = teacherInstConfig?.parent_institution_id || null;

      const callerRole = (callerProfile?.role || caller.app_metadata?.role || '').toString().toLowerCase();
      const isSuperAdmin = callerRole === 'super_admin' || callerRole === 'manager' || !!callerInst?.is_super_admin;
      const callerInstIds = new Set([caller.id, callerProfile?.institution_id].filter(Boolean));
      const isDirectInst = callerInstIds.has(targetTeacher.institution_id);
      const isParentInst = Boolean(teacherParentId && callerInstIds.has(teacherParentId));

      let isAuthorized = isSuperAdmin;
      if (!isAuthorized && (isDirectInst || isParentInst)) {
        if (callerRole === 'teacher') {
          isAuthorized = Boolean(callerProfile?.permissions?.can_manage_teachers || caller.id === targetTeacher.id);
        } else {
          isAuthorized = true;
        }
      }

      if (!isAuthorized) {
        return res.status(403).json({ error: 'Forbidden: Not authorized to update this teacher photo' });
      }

      let finalPhotoUrl = photo_url as string | undefined;

      if (imageBase64 && typeof imageBase64 === 'string') {
        const base64Match = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
        const resolvedContentType = base64Match ? base64Match[1] : (contentType || 'image/webp');
        const rawBase64 = base64Match ? base64Match[2] : imageBase64;
        const fileBuffer = Buffer.from(rawBase64, 'base64');

        if (!fileBuffer.length) {
          return res.status(400).json({ error: 'Invalid image payload' });
        }

        // Clean up old photo from storage
        if (targetTeacher.photo_url) {
          try {
            const urlWithoutQuery = String(targetTeacher.photo_url).split('?')[0];
            const marker = 'teacher_photos/';
            const markerIndex = urlWithoutQuery.indexOf(marker);
            if (markerIndex !== -1) {
              const oldStoragePath = urlWithoutQuery.substring(markerIndex);
              await supabase.storage.from('madrasah-assets').remove([oldStoragePath]);
            }
          } catch (cleanupErr) {
            console.warn('Failed to clean up old teacher photo:', cleanupErr);
          }
        }

        const ext = resolvedContentType.includes('png') ? 'png' : resolvedContentType.includes('jpeg') || resolvedContentType.includes('jpg') ? 'jpg' : 'webp';
        const fileName = `teacher_photo_${teacherId}_${Date.now()}.${ext}`;
        const filePath = `teacher_photos/${fileName}`;

        let { error: uploadError } = await supabase.storage
          .from('madrasah-assets')
          .upload(filePath, fileBuffer, {
            cacheControl: '2592000',
            contentType: resolvedContentType,
            upsert: true
          });

        if (uploadError && String(uploadError.message || '').toLowerCase().includes('not found')) {
          await supabase.storage.createBucket('madrasah-assets', { public: true }).catch(() => {});
          const retryUpload = await supabase.storage
            .from('madrasah-assets')
            .upload(filePath, fileBuffer, {
              cacheControl: '2592000',
              contentType: resolvedContentType,
              upsert: true
            });
          uploadError = retryUpload.error;
        }

        if (uploadError) throw uploadError;

        const { data: publicUrlData } = supabase.storage
          .from('madrasah-assets')
          .getPublicUrl(filePath);
        finalPhotoUrl = publicUrlData.publicUrl;
      }

      if (!finalPhotoUrl) {
        return res.status(400).json({ error: 'Could not resolve photo URL' });
      }

      const { data: updatedTeacher, error: updateErr } = await supabase
        .from('teachers')
        .update({ photo_url: finalPhotoUrl })
        .eq('id', teacherId)
        .select('id, photo_url')
        .single();

      if (updateErr) throw updateErr;

      return res.status(200).json({
        success: true,
        photo_url: finalPhotoUrl,
        teacher: updatedTeacher
      });
    }

    if (action === 'permissions' && req.method === 'POST') {
      const { teacher_id, permissions } = body;
      if (!teacher_id || !permissions) return res.status(400).json({ error: 'Teacher ID and permissions are required' });
      const { error } = await supabase.from('teacher_permissions').upsert({ teacher_id, ...permissions });
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    return res.status(404).json({ error: 'Action not found' });
  } catch (err: any) {
    console.error(`Teachers API error (${action}):`, err);
    
    // Safely extract error message
    const errorMessage = err.message || err.error_description || 'Internal server error';
    const errorCode = err.code || null;
    const errorDetails = err.details || err.hint || null;

    return res.status(500).json({ 
      error: errorMessage,
      details: errorDetails,
      code: errorCode
    });
  }
}
