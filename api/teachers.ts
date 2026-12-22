
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import * as crypto from 'crypto';

const supabase = getSupabaseAdmin();

export default async function handler(req, res) {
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

      const cleanMobile = String(mobile || '').trim();
      const passwordHash = crypto.createHash('sha256').update(String(password).trim()).digest('hex');

      const { data: teacher, error } = await supabase.rpc('check_teacher_login', { 
        p_mobile: cleanMobile, 
        p_password_hash: passwordHash 
      });

      if (error) throw error;
      if (!teacher || teacher.length === 0) {
        return res.status(401).json({ error: 'Invalid mobile number or password' });
      }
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
      const institute_id = req.query.institute_id || url.searchParams.get('institute_id');
      if (!institute_id) return res.status(400).json({ error: 'Institute ID is required' });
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
          salary_type: t.salary_type === 'per_class' ? 'per_class' : 'monthly',
          per_class_rate: t.per_class_rate != null ? Number(t.per_class_rate) : 0,
          permissions: parsedPermissions
        };
      });
      return res.status(200).json({ teachers: formattedTeachers });
    }

    if (action === 'create' && req.method === 'POST') {
      const { institute_id, name, phone, pin, designation, qualification, basic_salary, salary_type, per_class_rate, photo_url, permissions, address, join_date, leave_date, sort_order, teacher_id_number, biometric_id } = body;
      if (!institute_id || !name || !phone || !pin) return res.status(400).json({ error: 'Required fields missing' });
      
      const normalizedSalaryType = salary_type === 'per_class' ? 'per_class' : 'monthly';
      const parsedPerClassRate = per_class_rate !== undefined && per_class_rate !== null && per_class_rate !== ''
        ? Math.max(0, Number(per_class_rate) || 0)
        : 0;
      console.log('Creating teacher:', { institute_id, name, phone, basic_salary, salary_type: normalizedSalaryType, per_class_rate: parsedPerClassRate });

      const passwordHash = crypto.createHash('sha256').update(pin).digest('hex');
      const cleanQualification = qualification ? String(qualification).trim() : "";

      const finalPermissions = { ...permissions, qualification: cleanQualification, address, join_date, leave_date, sort_order, teacher_id_number: teacher_id_number ? String(teacher_id_number).trim() : "", biometric_id: biometric_id ? String(biometric_id).trim() : "", raw_password: pin };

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
        permissions: finalPermissions
      }});
    }

    if (action === 'update-pin' && req.method === 'POST') {
      const { id, pin } = body;
      if (!id || !pin) return res.status(400).json({ error: 'ID and pin are required' });
      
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

    if (action === 'attendance' && req.method === 'GET') {
      const institute_id = req.query.institute_id || url.searchParams.get('institute_id');
      const date = req.query.date || url.searchParams.get('date');
      if (!institute_id || !date) return res.status(400).json({ error: 'Institute ID and date are required' });
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = instData.config_json || {};
      const attendanceData = config.teacher_attendance?.[date] || {};
      
      return res.status(200).json({ attendance: attendanceData });
    }

    if (action === 'save-attendance' && req.method === 'POST') {
      const { institute_id, date, attendance } = body;
      if (!institute_id || !date || !attendance) return res.status(400).json({ error: 'Missing required fields' });
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = instData.config_json || {};
      if (!config.teacher_attendance) config.teacher_attendance = {};
      
      config.teacher_attendance[date] = attendance;
      
      const { error: updateError } = await supabase.from('institutions').update({ config_json: config }).eq('id', institute_id);
      if (updateError) throw updateError;
      
      return res.status(200).json({ success: true });
    }

    if (action === 'attendance-report' && req.method === 'GET') {
      const institute_id = req.query.institute_id || url.searchParams.get('institute_id');
      const month = req.query.month || url.searchParams.get('month'); // YYYY-MM
      if (!institute_id) return res.status(400).json({ error: 'Institute ID is required' });
      
      const { data: instData, error: instError } = await supabase.from('institutions').select('config_json').eq('id', institute_id).single();
      if (instError) throw instError;
      
      const config = instData.config_json || {};
      const allAttendance = config.teacher_attendance || {};
      
      // Filter by month if provided
      let result = allAttendance;
      if (month) {
        result = {};
        Object.keys(allAttendance).forEach(date => {
          if (date.startsWith(month as string)) {
            result[date] = allAttendance[date];
          }
        });
      }
      
      return res.status(200).json({ report: result });
    }

    if (action === 'update' && req.method === 'PUT') {
      const { id, name, phone, pin, designation, qualification, basic_salary, salary_type, per_class_rate, photo_url, is_active, permissions, address, join_date, leave_date, sort_order, teacher_id_number, biometric_id } = body;
      if (!id) return res.status(400).json({ error: 'Teacher ID is required' });
      
      const cleanQualification = qualification !== undefined
        ? String(qualification).trim()
        : (typeof permissions?.qualification === 'string' ? permissions.qualification.trim() : "");

      const finalPermissions = {
        ...permissions,
        qualification: cleanQualification,
        address,
        join_date,
        leave_date,
        sort_order,
        teacher_id_number: teacher_id_number !== undefined ? String(teacher_id_number).trim() : (permissions?.teacher_id_number || ""),
        biometric_id: biometric_id !== undefined ? String(biometric_id).trim() : (permissions?.biometric_id || "")
      };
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

      return res.status(200).json({
        success: true,
        qualification: finalPermissions.qualification || "",
        teacher_id_number: finalPermissions.teacher_id_number || "",
        biometric_id: finalPermissions.biometric_id || ""
      });
    }

    if (action === 'delete' && req.method === 'DELETE') {
      const id = req.query.id || url.searchParams.get('id') || body?.id;
      if (!id) return res.status(400).json({ error: 'Teacher ID is required' });
      
      console.log('Deleting teacher:', id);
      
      // Cleanup database records in parallel to improve performance
      const [teacherResult, profileResult, permResult] = await Promise.all([
        supabase.from('teachers').delete().eq('id', id),
        supabase.from('profiles').delete().eq('id', id),
        supabase.from('teacher_permissions').delete().eq('teacher_id', id)
      ]);

      if (teacherResult.error) throw teacherResult.error;
      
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

      const [{ data: callerProfile }, { data: callerInst }, { data: teacherInst }] = await Promise.all([
        supabase.from('profiles').select('id, role, institution_id, permissions').eq('id', caller.id).maybeSingle(),
        supabase.from('institutions').select('id, is_super_admin').eq('id', caller.id).maybeSingle(),
        supabase.from('institutions').select('id, config_json').eq('id', targetTeacher.institution_id).maybeSingle()
      ]);

      let teacherInstConfig = teacherInst?.config_json || {};
      if (typeof teacherInstConfig === 'string') {
        try { teacherInstConfig = JSON.parse(teacherInstConfig); } catch { teacherInstConfig = {}; }
      }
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

        await supabase.storage.createBucket('madrasah-assets', { public: true }).catch(() => {});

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

        const { error: uploadError } = await supabase.storage
          .from('madrasah-assets')
          .upload(filePath, fileBuffer, {
            cacheControl: '2592000',
            contentType: resolvedContentType,
            upsert: true
          });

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
