import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import crypto from 'crypto';

const BRANCH_SUPER_ADMIN_EMAILS = new Set([
  'kmibrahim@gmail.com',
  'thedevomix@gmail.com',
  'ibrahimkhan269596@gmail.com',
  'admin@deenora.com'
]);

const parseBranchCfg = (cfg: any): Record<string, any> => {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try { return JSON.parse(cfg) || {}; } catch { return {}; }
  }
  return typeof cfg === 'object' ? { ...cfg } : {};
};

async function verifyInstitutionAccess(
  req: VercelRequest,
  supabase: any,
  targetInstitutionId: string,
  options: { requireRootAdmin?: boolean; allowChildMember?: boolean } = {}
): Promise<{ ok: boolean; status: number; error?: string; userId?: string; isSuperOrManager?: boolean }> {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token === 'undefined' || token === 'null') {
    return { ok: false, status: 401, error: 'অননুমোদিত অনুরোধ: অনুগ্রহ করে পুনরায় লগইন করুন।' };
  }

  const { data: authData, error: authErr } = await supabase.auth.getUser(token);
  if (authErr || !authData?.user) {
    return { ok: false, status: 401, error: 'সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।' };
  }

  const user = authData.user;
  const userEmail = (user.email || '').trim().toLowerCase();

  const [{ data: profile }, { data: callerInst }, { data: callerTeacher }] = await Promise.all([
    supabase.from('profiles').select('id, role, institution_id').eq('id', user.id).maybeSingle(),
    supabase.from('institutions').select('id, is_super_admin').eq('id', user.id).maybeSingle(),
    supabase.from('teachers').select('id, institution_id').eq('id', user.id).maybeSingle()
  ]);

  const role = String(profile?.role || user.app_metadata?.role || '').toLowerCase();
  const isSuperOrManager =
    BRANCH_SUPER_ADMIN_EMAILS.has(userEmail) ||
    Boolean(callerInst?.is_super_admin) ||
    role === 'super_admin' ||
    role === 'manager';

  if (isSuperOrManager) {
    return { ok: true, status: 200, userId: user.id, isSuperOrManager: true };
  }

  const { data: targetInst, error: targetErr } = await supabase
    .from('institutions')
    .select('id, email, config_json')
    .eq('id', targetInstitutionId)
    .maybeSingle();

  if (targetErr || !targetInst) {
    return { ok: false, status: 404, error: 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।' };
  }

  const targetCfg = parseBranchCfg(targetInst.config_json);
  const rootId = targetCfg.parent_institution_id || targetInst.id;

  let rootEmail = targetInst.email || '';
  if (rootId !== targetInst.id) {
    const { data: rootRow } = await supabase.from('institutions').select('email').eq('id', rootId).maybeSingle();
    if (rootRow?.email) rootEmail = rootRow.email;
  }

  const callerInstIds = new Set<string>(
    [user.id, profile?.institution_id, callerTeacher?.institution_id].filter(Boolean) as string[]
  );
  const isTeacher = role === 'teacher' && Boolean(callerTeacher?.id);
  const isDirectRootOwner =
    callerInstIds.has(rootId) ||
    (Boolean(rootEmail) && Boolean(userEmail) && rootEmail.trim().toLowerCase() === userEmail);

  if (options.requireRootAdmin) {
    if (isTeacher || !isDirectRootOwner) {
      return { ok: false, status: 403, error: 'এই কাজের জন্য মূল প্রতিষ্ঠানের অ্যাডমিন অনুমতি প্রয়োজন।' };
    }
    return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
  }

  if (options.allowChildMember) {
    if (isDirectRootOwner || callerInstIds.has(targetInst.id)) {
      return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
    }
    // Also allow any member belonging to a sibling child branch of the same root
    for (const cid of callerInstIds) {
      const { data: memberInst } = await supabase.from('institutions').select('config_json').eq('id', cid).maybeSingle();
      if (parseBranchCfg(memberInst?.config_json)?.parent_institution_id === rootId) {
        return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
      }
    }
    return { ok: false, status: 403, error: 'এই প্রতিষ্ঠানের শাখা দেখার অনুমতি নেই।' };
  }

  // Standard write (update-settings / update-theme): own institution admin or parent root admin
  const isDirectTargetOwner =
    callerInstIds.has(targetInst.id) ||
    (Boolean(targetInst.email) && Boolean(userEmail) && String(targetInst.email).trim().toLowerCase() === userEmail);

  if (isTeacher || (!isDirectTargetOwner && !isDirectRootOwner)) {
    return { ok: false, status: 403, error: 'এই প্রতিষ্ঠানের সেটিংস পরিবর্তনের অনুমতি নেই।' };
  }

  return { ok: true, status: 200, userId: user.id, isSuperOrManager: false };
}

const isTrustedBranchOrigin = (origin: string, hostHeader?: string): boolean => {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:') return true;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
    if (hostHeader) {
      const hostNameOnly = hostHeader.split(':')[0].toLowerCase();
      if (hostname === hostNameOnly) return true;
    }
    if (
      hostname === 'deenora.com' ||
      hostname.endsWith('.deenora.com') ||
      hostname === 'deenora.app' ||
      hostname.endsWith('.deenora.app') ||
      hostname.endsWith('.vercel.app') ||
      hostname.endsWith('.run.app')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Set trusted-origin CORS headers
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (origin && isTrustedBranchOrigin(origin, req.headers.host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const supabase = getSupabaseAdmin();
  const { action } = req.body || req.query || {};

  // Helper to safely paginate large Supabase queries past the default 1,000 row limit
  const fetchAllRows = async <T = any>(
    buildQuery: (from: number, to: number) => any,
    pageSize = 1000,
    maxPages = 25
  ): Promise<T[]> => {
    const all: T[] = [];
    for (let page = 0; page < maxPages; page++) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      const { data, error } = await buildQuery(from, to);
      if (error) throw error;
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < pageSize) break;
    }
    return all;
  };

  try {
    // 0. CONSOLIDATED MULTI-BRANCH REPORT (Root Admin / Super Admin / Manager Only)
    if (action === 'get-consolidated-report') {
      const institutionId = String(req.body?.institutionId || req.query?.institutionId || '').trim();
      if (!institutionId || !/^[0-9a-fA-F-]{32,36}$/.test(institutionId)) {
        return res.status(400).json({ error: 'Valid institutionId is required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Compute Asia/Dhaka defaults for date (YYYY-MM-DD) and month (YYYY-MM)
      const dhakaToday = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const dhakaCurrentMonth = dhakaToday.slice(0, 7);

      const rawMonth = String(req.body?.month || req.query?.month || '').trim();
      const rawDate = String(req.body?.date || req.query?.date || '').trim();

      if (rawMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
        return res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM.' });
      }
      if (rawDate && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawDate)) {
        return res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }

      const targetMonth = rawMonth || dhakaCurrentMonth;
      const targetDate = rawDate || dhakaToday;

      // Compute inclusive start & end dates for targetMonth
      const [yStr, mStr] = targetMonth.split('-');
      const yearNum = Number(yStr);
      const monthNum = Number(mStr);
      const lastDay = new Date(yearNum, monthNum, 0).getDate();
      const monthStart = `${targetMonth}-01`;
      const monthEnd = `${targetMonth}-${String(lastDay).padStart(2, '0')}`;
      const monthEndTimestamp = `${monthEnd}T23:59:59.999Z`;

      // Resolve rootId (supports Main Account admin even when currently viewing a child campus)
      const { data: currentInstRow, error: currInstErr } = await supabase
        .from('institutions')
        .select('id, config_json')
        .eq('id', institutionId)
        .maybeSingle();

      if (currInstErr || !currentInstRow) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const rootId = parseBranchCfg(currentInstRow.config_json)?.parent_institution_id || currentInstRow.id;

      // Fetch Root Institution + Child Branches strictly under rootId
      const [{ data: rootInst, error: rootErr }, { data: childBranchesRaw, error: childErr }] = await Promise.all([
        supabase
          .from('institutions')
          .select('id, name, address, phone, logo_url, institution_type, status, is_active, config_json, sms_balance, balance, created_at')
          .eq('id', rootId)
          .single(),
        supabase
          .from('institutions')
          .select('id, name, address, phone, logo_url, institution_type, status, is_active, config_json, sms_balance, balance, created_at')
          .filter('config_json->>parent_institution_id', 'eq', rootId),
      ]);

      if (rootErr || !rootInst) {
        return res.status(404).json({ error: 'Main institution not found' });
      }
      if (childErr) throw childErr;

      const activeChildBranches = (childBranchesRaw || []).filter(
        (b: any) => b.status !== 'deleted' && parseBranchCfg(b.config_json)?.deleted !== true
      );

      const allBranchRecords = [
        { ...rootInst, isMain: true },
        ...activeChildBranches.map((b: any) => ({ ...b, isMain: false })),
      ];
      const allIds = allBranchRecords.map((b: any) => b.id);

      // Parallel paginated queries across Main + all Child Branches (strictly scoped to allIds)
      const [students, teachers, classes, attendanceRows, ledgerRows, feeRows] = await Promise.all([
        fetchAllRows<{ id: string; institution_id: string; class_id: string | null }>((from, to) =>
          supabase
            .from('students')
            .select('id, institution_id, class_id')
            .in('institution_id', allIds)
            .neq('is_active', false)
            .range(from, to)
        ),
        fetchAllRows<{ id: string; institution_id: string; status: string | null }>((from, to) =>
          supabase
            .from('teachers')
            .select('id, institution_id, status')
            .in('institution_id', allIds)
            .eq('status', 'active')
            .range(from, to)
        ),
        fetchAllRows<{ id: string; institution_id: string }>((from, to) =>
          supabase
            .from('classes')
            .select('id, institution_id')
            .in('institution_id', allIds)
            .range(from, to)
        ),
        fetchAllRows<{ institution_id: string; student_id: string; class_id: string | null; status: string }>((from, to) =>
          supabase
            .from('attendance')
            .select('institution_id, student_id, class_id, status')
            .in('institution_id', allIds)
            .eq('date', targetDate)
            .range(from, to)
        ),
        fetchAllRows<{ institution_id: string; type: string; amount: number; category: string | null; description: string | null; transaction_date: string }>((from, to) =>
          supabase
            .from('ledger')
            .select('institution_id, type, amount, category, description, transaction_date')
            .in('institution_id', allIds)
            .gte('transaction_date', monthStart)
            .lte('transaction_date', monthEndTimestamp)
            .range(from, to)
        ),
        fetchAllRows<{ id: string; institution_id: string; amount_paid: number; month: string | null }>((from, to) =>
          supabase
            .from('fees')
            .select('id, institution_id, amount_paid, month')
            .in('institution_id', allIds)
            .eq('month', targetMonth)
            .range(from, to)
        ),
      ]);

      // Group records by institution_id for O(N) aggregation
      const studentsByBranch = new Map<string, { id: string; class_id: string | null }[]>();
      const teachersByBranch = new Map<string, { id: string }[]>();
      const classesByBranch = new Map<string, number>();
      const attByBranch = new Map<string, { student_id: string; class_id: string | null; status: string }[]>();
      const ledgerByBranch = new Map<string, { type: string; amount: number; category: string | null; description: string | null }[]>();
      const feesByBranch = new Map<string, { id: string; amount_paid: number }[]>();

      allIds.forEach((id) => {
        studentsByBranch.set(id, []);
        teachersByBranch.set(id, []);
        classesByBranch.set(id, 0);
        attByBranch.set(id, []);
        ledgerByBranch.set(id, []);
        feesByBranch.set(id, []);
      });

      students.forEach((s) => studentsByBranch.get(s.institution_id)?.push(s));
      teachers.forEach((t) => teachersByBranch.get(t.institution_id)?.push(t));
      classes.forEach((c) => classesByBranch.set(c.institution_id, (classesByBranch.get(c.institution_id) || 0) + 1));
      attendanceRows.forEach((a) => attByBranch.get(a.institution_id)?.push(a));
      ledgerRows.forEach((l) => ledgerByBranch.get(l.institution_id)?.push(l));
      feeRows.forEach((f) => feesByBranch.get(f.institution_id)?.push(f));

      const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      const feeCategoryRegex = /fee|tuition|admission|exam|session|student|বেতন|ফি|ভর্তি|মাসিক/i;

      const rootCfg = parseBranchCfg(rootInst.config_json);
      const isSharedWallet = rootCfg.shared_branch_wallet === true;

      const branchesBreakdown = allBranchRecords.map((b: any) => {
        const bStudents = studentsByBranch.get(b.id) || [];
        const bTeachers = teachersByBranch.get(b.id) || [];
        const bClassesCount = classesByBranch.get(b.id) || 0;
        const bAtt = attByBranch.get(b.id) || [];
        const bLedger = ledgerByBranch.get(b.id) || [];
        const bFees = feesByBranch.get(b.id) || [];

        // Student Attendance calculation matching Home.tsx precedence (leave > late > half_day > present > absent)
        const studentClassMap = new Map<string, string | null>();
        bStudents.forEach((s) => studentClassMap.set(s.id, s.class_id));

        const recordedClassIds = new Set<string>();
        const studentStatusesMap = new Map<string, string[]>();

        bAtt.forEach((a) => {
          if (a.class_id) recordedClassIds.add(a.class_id);
          const expectedClassId = studentClassMap.get(a.student_id);
          if (a.class_id && expectedClassId && a.class_id !== expectedClassId) return;
          if (!studentStatusesMap.has(a.student_id)) studentStatusesMap.set(a.student_id, []);
          studentStatusesMap.get(a.student_id)!.push(String(a.status || '').toLowerCase());
        });

        bStudents.forEach((s) => {
          if (s.class_id && studentStatusesMap.has(s.id)) {
            recordedClassIds.add(s.class_id);
          }
        });

        let studentPresent = 0;
        let studentOnTime = 0;
        let studentLate = 0;
        let studentAbsent = 0;
        let studentLeave = 0;

        bStudents.forEach((s) => {
          const hasClassAtt = s.class_id ? recordedClassIds.has(s.class_id) : studentStatusesMap.has(s.id);
          if (!hasClassAtt) return;
          const statuses = studentStatusesMap.get(s.id) || [];
          let finalStatus = 'absent';
          if (statuses.length === 0) finalStatus = 'absent';
          else if (statuses.includes('leave')) finalStatus = 'leave';
          else if (statuses.includes('late')) finalStatus = 'late';
          else if (statuses.includes('half_day')) finalStatus = 'half_day';
          else if (statuses.includes('present')) finalStatus = 'present';
          else finalStatus = 'absent';

          if (finalStatus === 'present') {
            studentPresent++;
            studentOnTime++;
          } else if (finalStatus === 'late') {
            studentPresent++;
            studentLate++;
          } else if (finalStatus === 'half_day') {
            studentPresent++;
          } else if (finalStatus === 'leave') {
            studentLeave++;
          } else {
            studentAbsent++;
          }
        });

        const studentAttendancePct =
          bStudents.length > 0 ? Math.round((studentPresent / bStudents.length) * 1000) / 10 : 0;

        // Teacher Attendance from config_json.teacher_attendance[targetDate]
        const bCfg = parseBranchCfg(b.config_json);
        const teacherAttDay = bCfg?.teacher_attendance?.[targetDate];
        const activeTeacherIds = new Set(bTeachers.map((t) => t.id));

        let teacherPresent = 0;
        let teacherOnTime = 0;
        let teacherLate = 0;
        let teacherAbsent = 0;
        let teacherLeave = 0;

        if (teacherAttDay && typeof teacherAttDay === 'object') {
          Object.entries(teacherAttDay).forEach(([tid, rawVal]) => {
            if (activeTeacherIds.size > 0 && !activeTeacherIds.has(tid)) return;
            const statusStr = String(
              typeof rawVal === 'string' ? rawVal : (rawVal as any)?.status || ''
            ).toLowerCase();
            if (statusStr === 'present') {
              teacherPresent++;
              teacherOnTime++;
            } else if (statusStr === 'late') {
              teacherPresent++;
              teacherLate++;
            } else if (statusStr === 'half_day') {
              teacherPresent++;
            } else if (statusStr === 'leave') {
              teacherLeave++;
            } else if (statusStr === 'absent') {
              teacherAbsent++;
            }
          });
        }

        const teacherAttendancePct =
          bTeachers.length > 0 ? Math.round((teacherPresent / bTeachers.length) * 1000) / 10 : 0;

        // Monthly Financials (Ledger as single source of truth for Income & Expense to match Home.tsx with zero double-counting)
        let totalIncome = 0;
        let totalExpense = 0;
        let ledgerFeeIncome = 0;

        bLedger.forEach((entry) => {
          const amt = Number(entry.amount) || 0;
          if (amt <= 0) return;
          if (entry.type === 'income') {
            totalIncome += amt;
            const desc = String(entry.description || '');
            const cat = String(entry.category || '');
            if (desc.includes('FEE_ID:') || feeCategoryRegex.test(cat)) {
              ledgerFeeIncome += amt;
            }
          } else if (entry.type === 'expense') {
            totalExpense += amt;
          }
        });

        const feesTableSum = bFees.reduce((sum, f) => sum + (Number(f.amount_paid) || 0), 0);
        // Use ledger fee income (actual cash collected during targetMonth) when present, fallback to fees table for targetMonth
        const totalFeeCollected = ledgerFeeIncome > 0 ? ledgerFeeIncome : feesTableSum;
        if (totalIncome === 0 && feesTableSum > 0) {
          totalIncome = feesTableSum;
        }
        const netBalance = totalIncome - totalExpense;

        return {
          id: b.id,
          name: b.name,
          isMain: Boolean(b.isMain),
          address: b.address || '',
          phone: b.phone || '',
          institution_type: b.institution_type || 'madrasah',
          status: b.status || 'active',
          is_active: b.is_active !== false,
          totalStudents: bStudents.length,
          totalTeachers: bTeachers.length,
          totalClasses: bClassesCount,
          attendance: {
            studentPresent,
            studentOnTime,
            studentLate,
            studentAbsent,
            studentLeave,
            studentAttendancePct,
            teacherPresent,
            teacherOnTime,
            teacherLate,
            teacherAbsent,
            teacherLeave,
            teacherAttendancePct,
          },
          financials: {
            totalIncome: round2(totalIncome),
            totalFeeCollected: round2(totalFeeCollected),
            totalExpense: round2(totalExpense),
            netBalance: round2(netBalance),
          },
          wallet: {
            balance: round2(Number(b.balance) || 0),
            sms_balance: Math.round(Number(b.sms_balance) || 0),
            isSharedPool: !b.isMain && isSharedWallet && Number(b.sms_balance || 0) === 0 && Number(b.balance || 0) === 0,
          },
        };
      });

      // Compute Grand Totals across Main + all Child Branches
      const totals = branchesBreakdown.reduce(
        (acc, b) => {
          acc.totalBranches += 1;
          acc.totalStudents += b.totalStudents;
          acc.totalTeachers += b.totalTeachers;
          acc.totalClasses += b.totalClasses;
          acc.studentPresent += b.attendance.studentPresent;
          acc.studentOnTime += b.attendance.studentOnTime;
          acc.studentLate += b.attendance.studentLate;
          acc.studentAbsent += b.attendance.studentAbsent;
          acc.studentLeave += b.attendance.studentLeave;
          acc.teacherPresent += b.attendance.teacherPresent;
          acc.teacherOnTime += b.attendance.teacherOnTime;
          acc.teacherLate += b.attendance.teacherLate;
          acc.teacherAbsent += b.attendance.teacherAbsent;
          acc.teacherLeave += b.attendance.teacherLeave;
          acc.totalIncome += b.financials.totalIncome;
          acc.totalFeeCollected += b.financials.totalFeeCollected;
          acc.totalExpense += b.financials.totalExpense;
          acc.netBalance += b.financials.netBalance;
          acc.totalVoiceBalance += b.wallet.balance;
          acc.totalSmsBalance += b.wallet.sms_balance;
          return acc;
        },
        {
          totalBranches: 0,
          totalStudents: 0,
          totalTeachers: 0,
          totalClasses: 0,
          studentPresent: 0,
          studentOnTime: 0,
          studentLate: 0,
          studentAbsent: 0,
          studentLeave: 0,
          teacherPresent: 0,
          teacherOnTime: 0,
          teacherLate: 0,
          teacherAbsent: 0,
          teacherLeave: 0,
          totalIncome: 0,
          totalFeeCollected: 0,
          totalExpense: 0,
          netBalance: 0,
          totalVoiceBalance: 0,
          totalSmsBalance: 0,
        }
      );

      const summaryTotals = {
        ...totals,
        studentAttendancePct:
          totals.totalStudents > 0 ? Math.round((totals.studentPresent / totals.totalStudents) * 1000) / 10 : 0,
        teacherAttendancePct:
          totals.totalTeachers > 0 ? Math.round((totals.teacherPresent / totals.totalTeachers) * 1000) / 10 : 0,
        totalIncome: round2(totals.totalIncome),
        totalFeeCollected: round2(totals.totalFeeCollected),
        totalExpense: round2(totals.totalExpense),
        netBalance: round2(totals.netBalance),
        totalVoiceBalance: round2(totals.totalVoiceBalance),
        sharedPoolSmsBalance: Math.round(Number(rootInst.sms_balance) || 0),
        sharedPoolVoiceBalance: round2(Number(rootInst.balance) || 0),
      };

      return res.status(200).json({
        success: true,
        rootId,
        month: targetMonth,
        date: targetDate,
        summaryTotals,
        branchesBreakdown,
      });
    }

    // 1. GET ALL BRANCHES FOR AN INSTITUTION
    if (action === 'get-branches' || (req.method === 'GET' && !action)) {
      const institutionId = (req.body?.institutionId || req.query?.institutionId) as string;
      if (!institutionId) {
        return res.status(400).json({ error: 'institutionId is required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId, { allowChildMember: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Check current institution to determine root
      const { data: currentInst, error: currErr } = await supabase
        .from('institutions')
        .select('id, name, address, phone, contact_email, logo_url, institution_type, theme, status, is_active, config_json, created_at, sms_balance, balance, subscription_end')
        .eq('id', institutionId)
        .single();

      if (currErr || !currentInst) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const parseCfg = (cfg: any): Record<string, any> => {
        if (!cfg) return {};
        if (typeof cfg === 'string') {
          try { return JSON.parse(cfg) || {}; } catch { return {}; }
        }
        return typeof cfg === 'object' ? { ...cfg } : {};
      };

      const rootId = parseCfg(currentInst.config_json)?.parent_institution_id || currentInst.id;

      // Fetch Root Institution (reuse currentInst when already on main campus) and Child Branches in parallel
      const [rootInst, childBranchesRes] = await Promise.all([
        rootId === currentInst.id
          ? Promise.resolve(currentInst)
          : supabase
              .from('institutions')
              .select('id, name, address, phone, contact_email, logo_url, institution_type, theme, status, is_active, config_json, created_at, sms_balance, balance, subscription_end')
              .eq('id', rootId)
              .single()
              .then((r: any) => r.data),
        supabase
          .from('institutions')
          .select('id, name, address, phone, contact_email, logo_url, institution_type, theme, status, is_active, config_json, created_at, sms_balance, balance, subscription_end')
          .filter('config_json->>parent_institution_id', 'eq', rootId)
      ]);
      const childBranches = childBranchesRes?.data || [];

      if (!rootInst) {
        return res.status(404).json({ error: 'Parent institution not found' });
      }

      // Auto-heal any child branches that remain deactivated or in trial while the main account is active
      const rootCfg = parseCfg(rootInst.config_json);
      const isRootActive = rootInst.is_active === true && rootInst.status !== 'suspended';
      const healedChildBranches = await Promise.all(
        (childBranches || []).map(async (b: any) => {
          const bCfg = parseCfg(b.config_json);
          const isManuallyRestricted = bCfg.branch_manually_disabled === true || b.status === 'suspended';
          const needsActivation = isRootActive && !isManuallyRestricted && (!b.is_active || b.status === 'trial');

          if (needsActivation) {
            const syncedCfg = {
              ...bCfg,
              ...(rootCfg.paid_months ? { paid_months: rootCfg.paid_months } : {}),
              ...(rootCfg.manual_activation_month ? { manual_activation_month: rootCfg.manual_activation_month } : {}),
              ...(rootCfg.package_name ? { package_name: rootCfg.package_name } : {}),
              ...(rootCfg.package_rate ? { package_rate: rootCfg.package_rate } : {}),
              ...(rootCfg.subscription_type ? { subscription_type: rootCfg.subscription_type } : {})
            };
            const healPayload: Record<string, any> = {
              is_active: true,
              status: 'active',
              config_json: syncedCfg,
              ...(rootInst.subscription_end ? { subscription_end: rootInst.subscription_end } : {})
            };
            try {
              await supabase.from('institutions').update(healPayload).eq('id', b.id);
              return { ...b, ...healPayload };
            } catch (healErr) {
              console.warn('Non-fatal branch auto-heal error:', healErr);
              return { ...b, is_active: true, status: 'active', config_json: syncedCfg };
            }
          }
          return b;
        })
      );

      const allBranchRecords = [
        { ...rootInst, isMain: true },
        ...healedChildBranches.map(b => ({ ...b, isMain: false }))
      ];

      const allIds = allBranchRecords.map(b => b.id);

      // Fetch student and teacher counts in parallel
      const [{ data: students }, { data: teachers }] = await Promise.all([
        supabase
          .from('students')
          .select('institution_id')
          .in('institution_id', allIds)
          .neq('is_active', false),
        supabase
          .from('teachers')
          .select('institution_id')
          .in('institution_id', allIds)
          .eq('status', 'active')
      ]);

      const studentCountMap: Record<string, number> = {};
      const teacherCountMap: Record<string, number> = {};

      (students || []).forEach(s => {
        studentCountMap[s.institution_id] = (studentCountMap[s.institution_id] || 0) + 1;
      });

      (teachers || []).forEach(t => {
        teacherCountMap[t.institution_id] = (teacherCountMap[t.institution_id] || 0) + 1;
      });

      const totalStudentsAllBranches = (students || []).length;
      const totalTeachersAllBranches = (teachers || []).length;

      const formattedBranches = allBranchRecords.map(b => ({
        id: b.id,
        name: b.name,
        isMain: b.isMain,
        address: b.address || '',
        phone: b.phone || '',
        contact_email: b.contact_email || '',
        logo_url: b.logo_url || null,
        institution_type: b.institution_type || 'madrasah',
        theme: b.theme || 'default',
        status: b.status || 'active',
        is_active: b.is_active,
        subscription_end: b.subscription_end || null,
        config_json: b.config_json || {},
        studentCount: studentCountMap[b.id] || 0,
        teacherCount: teacherCountMap[b.id] || 0,
        directStudentCount: studentCountMap[b.id] || 0,
        directTeacherCount: teacherCountMap[b.id] || 0,
        sms_balance: b.sms_balance || 0,
        balance: b.balance || 0,
        voice_sender_id: (b as any).voice_sender_id || '',
        voice_rate: (b as any).voice_rate || null,
        created_at: b.created_at
      }));

      const branchLimit = Number((rootInst.config_json as any)?.branch_limit ?? 0);
      const rootStudentLimit = Number((rootInst.config_json as any)?.student_limit ?? 0);
      const sharedBranchStudentLimit = (rootInst.config_json as any)?.shared_branch_student_limit !== false;
      const remainingStudentQuota = rootStudentLimit > 0 ? Math.max(0, rootStudentLimit - totalStudentsAllBranches) : null;

      return res.status(200).json({
        success: true,
        rootId,
        sharedSmsBalance: rootInst.sms_balance || 0,
        sharedVoiceBalance: rootInst.balance || 0,
        totalStudentsAllBranches,
        totalTeachersAllBranches,
        branchLimit,
        rootStudentLimit,
        sharedBranchStudentLimit,
        remainingStudentQuota,
        branches: formattedBranches
      });
    }

    // GET LATEST PUBLIC SITE CONFIG (RLS-safe for Super Admin, Main Admin & Child Branch Admin)
    if (action === 'get-public-site-config') {
      const { institutionId } = req.body;
      if (!institutionId) {
        return res.status(400).json({ error: 'institutionId is required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data, error } = await supabase
        .from('institutions')
        .select('id, config_json')
        .eq('id', institutionId)
        .maybeSingle();

      if (error || !data) {
        return res.status(404).json({ error: 'প্রতিষ্ঠানের তথ্য পাওয়া যায়নি।' });
      }

      return res.status(200).json({ success: true, config_json: data.config_json || {} });
    }

    // UPDATE INSTITUTION SETTINGS (Branch or Main)
    if (action === 'update-settings') {
      const {
        institutionId,
        name,
        address,
        phone,
        contact_email,
        voice_sender_id,
        logo_url,
        config_json,
        public_site_patch,
        public_site_notices,
      } = req.body;
      if (!institutionId) {
        return res.status(400).json({ error: 'institutionId is required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const updatePayload: any = {};
      if (name !== undefined) updatePayload.name = String(name).trim();
      if (address !== undefined) updatePayload.address = address ? String(address).trim() : null;
      if (phone !== undefined) updatePayload.phone = String(phone).trim();
      if (contact_email !== undefined) updatePayload.contact_email = contact_email ? String(contact_email).trim() : null;
      if (voice_sender_id !== undefined) updatePayload.voice_sender_id = voice_sender_id ? String(voice_sender_id).trim() : null;
      if (logo_url !== undefined) updatePayload.logo_url = logo_url;

      // Atomic server-side merge for Public Website updates so Super Admin slug & other config_json keys are never lost
      if (
        (public_site_patch && typeof public_site_patch === 'object') ||
        Array.isArray(public_site_notices)
      ) {
        const { data: currentInst, error: readErr } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', institutionId)
          .maybeSingle();

        if (readErr || !currentInst) {
          return res.status(404).json({ error: 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।' });
        }

        const latestCfg = parseBranchCfg(currentInst.config_json);
        const latestPublicSite =
          latestCfg.public_site && typeof latestCfg.public_site === 'object'
            ? { ...latestCfg.public_site }
            : {};
        const preservedSlug = latestPublicSite.slug;

        const mergedPublicSite: Record<string, any> = {
          ...latestPublicSite,
          ...(public_site_patch && typeof public_site_patch === 'object' ? public_site_patch : {}),
        };

        // Preserve and sanitize online_payment cleanly during atomic merge
        if (public_site_patch && typeof public_site_patch === 'object' && 'online_payment' in public_site_patch) {
          const rawOp = (public_site_patch as any).online_payment;
          if (rawOp && typeof rawOp === 'object') {
            const validType = (v: any) => {
              const s = String(v || '').trim().toLowerCase();
              return s === 'merchant' || s === 'agent' ? s : 'personal';
            };
            mergedPublicSite.online_payment = {
              enabled: Boolean(rawOp.enabled),
              title: String(rawOp.title || '').trim().slice(0, 140),
              instruction: String(rawOp.instruction || '').trim().slice(0, 400),
              enable_trx_form: Boolean(rawOp.enable_trx_form),
              bkash_number: String(rawOp.bkash_number || '').trim().slice(0, 30),
              bkash_type: validType(rawOp.bkash_type),
              nagad_number: String(rawOp.nagad_number || '').trim().slice(0, 30),
              nagad_type: validType(rawOp.nagad_type),
              rocket_number: String(rawOp.rocket_number || '').trim().slice(0, 30),
              rocket_type: validType(rawOp.rocket_type),
              bank_details: String(rawOp.bank_details || '').trim().slice(0, 600),
            };
          }
        } else if (latestPublicSite.online_payment !== undefined) {
          mergedPublicSite.online_payment = latestPublicSite.online_payment;
        }

        if (Array.isArray(public_site_notices)) {
          mergedPublicSite.notices = public_site_notices;
        }

        // Strictly preserve Super Admin slug unless changed via Super Admin panel
        if (preservedSlug !== undefined) {
          mergedPublicSite.slug = preservedSlug;
        } else {
          delete mergedPublicSite.slug;
        }

        updatePayload.config_json = {
          ...latestCfg,
          public_site: mergedPublicSite,
        };
      } else if (config_json !== undefined) {
        updatePayload.config_json = config_json;
      }

      const { data, error } = await supabase
        .from('institutions')
        .update(updatePayload)
        .eq('id', institutionId)
        .select()
        .single();

      if (error) {
        console.error('Error updating institution settings via API:', error);
        return res.status(500).json({ error: error.message });
      }

      return res.status(200).json({ success: true, institution: data });
    }

    // LIST PUBLIC ONLINE PAYMENT CONFIRMATIONS (__PUBLIC_PAYMENT__)
    if (action === 'list-public-payments') {
      const institutionId = String(req.body?.institutionId || req.query?.institutionId || '').trim();
      if (!institutionId || !/^[0-9a-fA-F-]{32,36}$/.test(institutionId)) {
        return res.status(400).json({ error: 'Valid institutionId is required' });
      }
      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data, error } = await supabase
        .from('messages')
        .select('id, institution_id, title, message, sender_name, created_at')
        .eq('institution_id', institutionId)
        .eq('class_name', '__PUBLIC_PAYMENT__')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        console.error('Error listing public payments:', error);
        return res.status(500).json({ error: 'পেমেন্ট তালিকা লোড করা যায়নি।' });
      }

      return res.status(200).json({ success: true, data: data || [] });
    }

    // DELETE PUBLIC ONLINE PAYMENT CONFIRMATION (__PUBLIC_PAYMENT__)
    if (action === 'delete-public-payment') {
      const institutionId = String(req.body?.institutionId || '').trim();
      const messageId = String(req.body?.messageId || '').trim();
      if (!institutionId || !/^[0-9a-fA-F-]{32,36}$/.test(institutionId) || !messageId) {
        return res.status(400).json({ error: 'Valid institutionId and messageId are required' });
      }
      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { error } = await supabase
        .from('messages')
        .delete()
        .eq('id', messageId)
        .eq('institution_id', institutionId)
        .eq('class_name', '__PUBLIC_PAYMENT__');

      if (error) {
        console.error('Error deleting public payment:', error);
        return res.status(500).json({ error: 'পেমেন্ট তথ্য মুছে ফেলা যায়নি।' });
      }

      return res.status(200).json({ success: true });
    }

    // UPDATE INSTITUTION THEME (Branch or Main)
    if (action === 'update-theme') {
      const { institutionId, theme } = req.body;
      if (!institutionId || !theme) {
        return res.status(400).json({ error: 'institutionId and theme are required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, institutionId);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data, error } = await supabase
        .from('institutions')
        .update({ theme })
        .eq('id', institutionId)
        .select('id, theme')
        .single();

      if (error) {
        console.error('Error updating institution theme via admin API:', error);
        return res.status(500).json({ error: error.message });
      }

      return res.status(200).json({ success: true, theme: data.theme });
    }

    // 2. CREATE A NEW BRANCH
    if (action === 'create-branch') {
      const { parent_institution_id, name, institution_type, address, phone, email } = req.body;

      if (!parent_institution_id) {
        return res.status(400).json({ error: 'parent_institution_id is required' });
      }
      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'শাখার নাম আবশ্যক' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, parent_institution_id, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // 1. Fetch parent institution
      const { data: parentInst, error: pError } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', parent_institution_id)
        .single();

      if (pError || !parentInst) {
        return res.status(404).json({ error: 'মূল প্রতিষ্ঠান খুঁজে পাওয়া যায়নি' });
      }

      // If the provided ID is already a child branch, link to its root
      const rootId = (parentInst.config_json as any)?.parent_institution_id || parentInst.id;
      const effectiveParent = rootId === parentInst.id ? parentInst : (await supabase.from('institutions').select('*').eq('id', rootId).single()).data || parentInst;

      // Check Super Admin configured branch limit
      const branchLimit = Number((effectiveParent.config_json as any)?.branch_limit ?? 0);

      // 2. Count existing branches
      const { data: existingChildren } = await supabase
        .from('institutions')
        .select('id')
        .filter('config_json->>parent_institution_id', 'eq', effectiveParent.id);

      const currentBranchCount = existingChildren?.length || 0;

      if (branchLimit <= 0) {
        return res.status(403).json({
          error: 'এই অ্যাকাউন্টে শাখা যুক্ত করার অনুমতি নেই। শাখা অপশন চালু করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'
        });
      }

      if (currentBranchCount >= branchLimit) {
        return res.status(403).json({
          error: `আপনার অ্যাকাউন্টে সর্বোচ্চ ${branchLimit} টি শাখা তৈরির সীমা নির্ধারিত রয়েছে। অতিরিক্ত শাখা যুক্ত করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।`
        });
      }

      const branchIndex = currentBranchCount + 1;
      const newBranchId = crypto.randomUUID();
      const codeBase = effectiveParent.institute_code || 'DNRA';
      const newInstituteCode = `${codeBase}-B${branchIndex}`;

      const currentYear = new Date().getFullYear().toString();
      const academicYearId = crypto.randomUUID();

      const newConfigJson = {
        ...(effectiveParent.config_json || {}),
        parent_institution_id: effectiveParent.id,
        is_branch: true,
        branch_name: name.trim(),
        shared_sms: true,
        active_academic_year_id: academicYearId,
        branches: []
      };

      // 3. Insert new branch institution
      const { data: createdBranch, error: insertError } = await supabase
        .from('institutions')
        .insert({
          id: newBranchId,
          name: name.trim(),
          address: (address || '').trim() || effectiveParent.address || '',
          phone: (phone || '').trim() || effectiveParent.phone || '',
          contact_email: (email || '').trim() || effectiveParent.contact_email || '',
          institution_type: institution_type || effectiveParent.institution_type || 'madrasah',
          logo_url: effectiveParent.logo_url || null,
          theme: effectiveParent.theme || 'default',
          status: effectiveParent.status || 'active',
          is_active: true,
          is_super_admin: false,
          balance: 0,
          sms_balance: 0,
          subscription_end: effectiveParent.subscription_end || null,
          institute_code: newInstituteCode,
          reve_api_key: effectiveParent.reve_api_key || null,
          reve_secret_key: effectiveParent.reve_secret_key || null,
          reve_caller_id: effectiveParent.reve_caller_id || null,
          reve_client_id: effectiveParent.reve_client_id || null,
          voice_sender_id: effectiveParent.voice_sender_id || null,
          automas_api_key: effectiveParent.automas_api_key || null,
          automas_masking_sender_id: effectiveParent.automas_masking_sender_id || null,
          automas_non_masking_sender_id: effectiveParent.automas_non_masking_sender_id || null,
          sms_rate: effectiveParent.sms_rate || null,
          voice_rate: effectiveParent.voice_rate || null,
          config_json: newConfigJson
        })
        .select()
        .single();

      if (insertError) {
        console.error('Error inserting branch institution:', insertError);
        return res.status(500).json({ error: `শাখা তৈরি করতে সমস্যা হয়েছে: ${insertError.message}` });
      }

      // 4. Create active academic year for new branch
      await supabase.from('academic_years').insert({
        id: academicYearId,
        institution_id: newBranchId,
        year_name: currentYear,
        start_date: `${currentYear}-01-01`,
        end_date: `${currentYear}-12-31`,
        status: 'active'
      });

      // 5. Update parent institution's branches list in config_json
      const parentBranches = (effectiveParent.config_json as any)?.branches || [];
      parentBranches.push({
        id: newBranchId,
        name: name.trim(),
        address: (address || '').trim(),
        phone: (phone || '').trim(),
        institution_type: institution_type || effectiveParent.institution_type,
        created_at: new Date().toISOString()
      });

      await supabase.from('institutions').update({
        config_json: {
          ...(effectiveParent.config_json || {}),
          branches: parentBranches
        }
      }).eq('id', effectiveParent.id);

      return res.status(200).json({
        success: true,
        message: 'নতুন শাখা সফলভাবে তৈরি করা হয়েছে!',
        branch: {
          id: newBranchId,
          name: name.trim(),
          isMain: false,
          address: (address || '').trim(),
          phone: (phone || '').trim(),
          institution_type: institution_type || effectiveParent.institution_type,
          studentCount: 0,
          teacherCount: 0,
          created_at: createdBranch.created_at
        }
      });
    }

    // 3. DELETE / REMOVE A BRANCH
    if (action === 'delete-branch') {
      const { branch_id, parent_institution_id } = req.body;
      if (!branch_id) {
        return res.status(400).json({ error: 'branch_id is required' });
      }

      // Fetch branch to verify it is a child branch and not root
      const { data: branchInst, error: bError } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', branch_id)
        .single();

      if (bError || !branchInst) {
        return res.status(404).json({ error: 'শাখা খুঁজে পাওয়া যায়নি' });
      }

      const rootId = parseBranchCfg(branchInst.config_json)?.parent_institution_id;
      if (!rootId) {
        return res.status(400).json({ error: 'প্রধান প্রতিষ্ঠান/ক্যাম্পাস মুছে ফেলা যাবে না' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, rootId, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Check parent matches
      if (parent_institution_id && parent_institution_id !== rootId && parent_institution_id !== branch_id) {
        return res.status(403).json({ error: 'এই শাখাটি মুছে ফেলার অনুমতি নেই' });
      }

      // Fetch parent institution to update config_json branches
      const { data: parentInst } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', rootId)
        .single();

      if (parentInst) {
        const parentBranches = ((parentInst.config_json as any)?.branches || []).filter(
          (b: any) => b.id !== branch_id
        );
        await supabase.from('institutions').update({
          config_json: {
            ...(parentInst.config_json || {}),
            branches: parentBranches
          }
        }).eq('id', rootId);
      }

      // Delete from institutions table
      const { error: delError } = await supabase
        .from('institutions')
        .delete()
        .eq('id', branch_id);

      if (delError) {
        console.error('Error deleting branch institution:', delError);
        return res.status(500).json({ error: `শাখা মুছতে সমস্যা হয়েছে: ${delError.message}` });
      }

      return res.status(200).json({
        success: true,
        message: 'শাখাটি সফলভাবে মুছে ফেলা হয়েছে!'
      });
    }

    // 4. ALLOCATE / TRANSFER SMS & VOICE BALANCE TO BRANCH
    if (action === 'allocate-balance') {
      const { parent_institution_id, branch_id, sms_amount, voice_amount } = req.body;

      if (!parent_institution_id || !branch_id) {
        return res.status(400).json({ error: 'parent_institution_id and branch_id are required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, parent_institution_id, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const numSms = Math.floor(Number(sms_amount) || 0);
      const numVoice = Number(Number(voice_amount || 0).toFixed(2));

      if (numSms === 0 && numVoice === 0) {
        return res.status(400).json({ error: 'অনুগ্রহ করে সঠিক SMS বা ভয়েস কল ব্যালেন্স পরিমাণ দিন' });
      }

      // Fetch parent institution
      const { data: parentInst, error: pErr } = await supabase
        .from('institutions')
        .select('id, name, sms_balance, balance, config_json')
        .eq('id', parent_institution_id)
        .single();

      if (pErr || !parentInst) {
        return res.status(404).json({ error: 'প্রধান প্রতিষ্ঠান খুঁজে পাওয়া যায়নি' });
      }

      // Fetch branch institution
      const { data: branchInst, error: bErr } = await supabase
        .from('institutions')
        .select('id, name, sms_balance, balance, config_json')
        .eq('id', branch_id)
        .single();

      if (bErr || !branchInst) {
        return res.status(404).json({ error: 'শাখা প্রতিষ্ঠান খুঁজে পাওয়া যায়নি' });
      }

      const branchParentId = parseBranchCfg(branchInst.config_json)?.parent_institution_id;
      if (!authCheck.isSuperOrManager && branchParentId !== parentInst.id) {
        return res.status(403).json({ error: 'নির্বাচিত শাখাটি এই মূল প্রতিষ্ঠানের অন্তর্গত নয়।' });
      }

      const parentSms = Number(parentInst.sms_balance || 0);
      const parentVoice = Number(parentInst.balance || 0);
      const branchSms = Number(branchInst.sms_balance || 0);
      const branchVoice = Number(branchInst.balance || 0);

      // Validate SMS transfer
      if (numSms > 0 && parentSms < numSms) {
        return res.status(400).json({
          error: `প্রধান প্রতিষ্ঠানে পর্যাপ্ত SMS ব্যালেন্স নেই। আপনার বর্তমান SMS ব্যালেন্স: ${parentSms} SMS, কিন্তু আপনি বরাদ্দ করতে চেয়েছেন: ${numSms} SMS`
        });
      }
      if (numSms < 0 && branchSms < Math.abs(numSms)) {
        return res.status(400).json({
          error: `শাখা অ্যাকাউন্টে পর্যাপ্ত SMS ব্যালেন্স নেই। শাখার বর্তমান SMS ব্যালেন্স: ${branchSms} SMS`
        });
      }

      // Validate Voice transfer
      if (numVoice > 0 && parentVoice < numVoice) {
        return res.status(400).json({
          error: `প্রধান প্রতিষ্ঠানে পর্যাপ্ত ভয়েস কল ব্যালেন্স নেই। আপনার বর্তমান ভয়েস ব্যালেন্স: ৳ ${parentVoice.toFixed(2)}, কিন্তু আপনি বরাদ্দ করতে চেয়েছেন: ৳ ${numVoice.toFixed(2)}`
        });
      }
      if (numVoice < 0 && branchVoice < Math.abs(numVoice)) {
        return res.status(400).json({
          error: `শাখা অ্যাকাউন্টে পর্যাপ্ত ভয়েস কল ব্যালেন্স নেই। শাখার বর্তমান ভয়েস ব্যালেন্স: ৳ ${branchVoice.toFixed(2)}`
        });
      }

      // Accurate arithmetic
      const newParentSms = Math.max(0, parentSms - numSms);
      const newBranchSms = Math.max(0, branchSms + numSms);

      const newParentVoice = Number(Math.max(0, parentVoice - numVoice).toFixed(2));
      const newBranchVoice = Number(Math.max(0, branchVoice + numVoice).toFixed(2));

      // Update Parent Institution
      const { error: parentUpdateErr } = await supabase
        .from('institutions')
        .update({
          sms_balance: newParentSms,
          balance: newParentVoice
        })
        .eq('id', parentInst.id);

      if (parentUpdateErr) {
        console.error('Error updating parent balance:', parentUpdateErr);
        return res.status(500).json({ error: 'প্রধান প্রতিষ্ঠানের ব্যালেন্স আপডেট করতে সমস্যা হয়েছে' });
      }

      // Update Branch Institution
      const { error: branchUpdateErr } = await supabase
        .from('institutions')
        .update({
          sms_balance: newBranchSms,
          balance: newBranchVoice
        })
        .eq('id', branchInst.id);

      if (branchUpdateErr) {
        console.error('Error updating branch balance:', branchUpdateErr);
        // Rollback parent balance if branch update fails
        await supabase
          .from('institutions')
          .update({ sms_balance: parentSms, balance: parentVoice })
          .eq('id', parentInst.id);
        return res.status(500).json({ error: 'শাখা প্রতিষ্ঠানের ব্যালেন্স আপডেট করতে সমস্যা হয়েছে' });
      }

      return res.status(200).json({
        success: true,
        message: 'শাখার ব্যালেন্স সফলভাবে আপডেট করা হয়েছে!',
        parentSms: newParentSms,
        parentVoice: newParentVoice,
        branchSms: newBranchSms,
        branchVoice: newBranchVoice
      });
    }

    // 5. ASSIGN VOICE CALL SENDER ID / RATE TO BRANCH
    if (action === 'assign-voice') {
      const { parent_institution_id, branch_id, voice_sender_id, voice_rate } = req.body;

      if (!parent_institution_id || !branch_id) {
        return res.status(400).json({ error: 'parent_institution_id and branch_id are required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, parent_institution_id, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      const { data: branchInst, error: bErr } = await supabase
        .from('institutions')
        .select('id, name, config_json')
        .eq('id', branch_id)
        .single();

      if (bErr || !branchInst) {
        return res.status(404).json({ error: 'শাখা প্রতিষ্ঠান খুঁজে পাওয়া যায়নি' });
      }

      if (!authCheck.isSuperOrManager && parseBranchCfg(branchInst.config_json)?.parent_institution_id !== parent_institution_id) {
        return res.status(403).json({ error: 'নির্বাচিত শাখাটি এই মূল প্রতিষ্ঠানের অন্তর্গত নয়।' });
      }

      const updatePayload: any = {};
      if (voice_sender_id !== undefined) updatePayload.voice_sender_id = String(voice_sender_id).trim() || null;
      if (voice_rate !== undefined && voice_rate !== '') updatePayload.voice_rate = Number(voice_rate) || null;

      const { error: updateErr } = await supabase
        .from('institutions')
        .update(updatePayload)
        .eq('id', branch_id);

      if (updateErr) {
        console.error('Error assigning voice to branch:', updateErr);
        return res.status(500).json({ error: 'ভয়েস সেটিংস আপডেট করতে সমস্যা হয়েছে' });
      }

      return res.status(200).json({
        success: true,
        message: 'শাখার ভয়েস সেটিংস সফলভাবে আপডেট করা হয়েছে!',
        voice_sender_id: updatePayload.voice_sender_id,
        voice_rate: updatePayload.voice_rate
      });
    }

    // 6. ASSIGN VOICE TEMPLATE TO BRANCHES
    if (action === 'assign-voice-template') {
      const { parent_institution_id, voice_template_id, target_branch_ids } = req.body;

      if (!parent_institution_id || !voice_template_id || !Array.isArray(target_branch_ids) || target_branch_ids.length === 0) {
        return res.status(400).json({ error: 'parent_institution_id, voice_template_id and target_branch_ids array are required' });
      }

      const authCheck = await verifyInstitutionAccess(req, supabase, parent_institution_id, { requireRootAdmin: true });
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Fetch original voice template
      const { data: originalVoice, error: vErr } = await supabase
        .from('voice_templates')
        .select('*')
        .eq('id', voice_template_id)
        .single();

      if (vErr || !originalVoice) {
        return res.status(404).json({ error: 'ভয়েস টেমপ্লেট খুঁজে পাওয়া যায়নি' });
      }

      if (!authCheck.isSuperOrManager && originalVoice.institution_id && originalVoice.institution_id !== parent_institution_id) {
        return res.status(403).json({ error: 'এই ভয়েস টেমপ্লেট এসাইন করার অনুমতি নেই।' });
      }

      if (!authCheck.isSuperOrManager) {
        const { data: branchRows } = await supabase
          .from('institutions')
          .select('id, config_json')
          .in('id', target_branch_ids);
        const validChildIds = new Set(
          (branchRows || [])
            .filter((b: any) => parseBranchCfg(b.config_json)?.parent_institution_id === parent_institution_id)
            .map((b: any) => b.id)
        );
        if (target_branch_ids.some((bid: string) => !validChildIds.has(bid))) {
          return res.status(403).json({ error: 'নির্বাচিত শাখাগুলোর সবগুলো এই মূল প্রতিষ্ঠানের অন্তর্গত নয়।' });
        }
      }

      const insertedRecords = [];

      for (const branchId of target_branch_ids) {
        // Check if template already exists for this branch
        let query = supabase
          .from('voice_templates')
          .select('id')
          .eq('institution_id', branchId);

        if (originalVoice.provider_voice_name) {
          query = query.eq('provider_voice_name', originalVoice.provider_voice_name);
        } else if (originalVoice.file_url) {
          query = query.eq('file_url', originalVoice.file_url);
        } else {
          query = query.eq('title', originalVoice.title);
        }

        const { data: existing } = await query.maybeSingle();

        if (existing) {
          // Update existing
          const { data: updated } = await supabase
            .from('voice_templates')
            .update({
              title: originalVoice.title,
              file_url: originalVoice.file_url,
              duration: originalVoice.duration,
              status: 'approved',
              admin_status: 'approved',
              provider_status: 'approved',
              provider_voice_id: originalVoice.provider_voice_id,
              provider_voice_name: originalVoice.provider_voice_name
            })
            .eq('id', existing.id)
            .select()
            .single();
          if (updated) insertedRecords.push(updated);
        } else {
          // Insert new
          const newId = crypto.randomUUID();
          const { data: inserted } = await supabase
            .from('voice_templates')
            .insert({
              id: newId,
              institution_id: branchId,
              title: originalVoice.title,
              file_url: originalVoice.file_url,
              duration: originalVoice.duration,
              status: 'approved',
              admin_status: 'approved',
              provider_status: 'approved',
              provider_voice_id: originalVoice.provider_voice_id,
              provider_voice_name: originalVoice.provider_voice_name
            })
            .select()
            .single();
          if (inserted) insertedRecords.push(inserted);
        }
      }

      return res.status(200).json({
        success: true,
        message: 'ভয়েস টেমপ্লেটটি নির্বাচিত শাখায় সফলভাবে এসাইন করা হয়েছে!',
        assignedCount: insertedRecords.length
      });
    }

    // Helper: Verify authenticated Main Account admin for sensitive student transfer actions
    const verifyMainAccountAdmin = async (parentInstitutionId: string) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return { ok: false as const, status: 401, error: 'অননুমোদিত অনুরোধ: অনুগ্রহ করে পুনরায় লগইন করুন।' };
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        return { ok: false as const, status: 401, error: 'অননুমোদিত অনুরোধ: সেশন টোকেন পাওয়া যায়নি।' };
      }

      const { data: authData, error: authErr } = await supabase.auth.getUser(token);
      if (authErr || !authData?.user) {
        return { ok: false as const, status: 401, error: 'সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।' };
      }

      const { data: parentInst, error: pErr } = await supabase
        .from('institutions')
        .select('id, name, email, config_json, is_active, status')
        .eq('id', parentInstitutionId)
        .maybeSingle();

      if (pErr || !parentInst) {
        return { ok: false as const, status: 404, error: 'মূল প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।' };
      }

      const parseCfg = (cfg: any): Record<string, any> => {
        if (!cfg) return {};
        if (typeof cfg === 'string') {
          try { return JSON.parse(cfg) || {}; } catch { return {}; }
        }
        return typeof cfg === 'object' ? { ...cfg } : {};
      };

      const parentCfg = parseCfg(parentInst.config_json);
      if (parentCfg.parent_institution_id) {
        return { ok: false as const, status: 403, error: 'শুধুমাত্র মেইন অ্যাকাউন্ট থেকে শাখায় শিক্ষার্থী ট্রান্সফার করা যাবে।' };
      }

      const userEmailLower = String(authData.user.email || '').trim().toLowerCase();
      const [{ data: userProfile }, { data: callerInst }] = await Promise.all([
        supabase.from('profiles').select('institution_id, role').eq('id', authData.user.id).maybeSingle(),
        supabase.from('institutions').select('is_super_admin').eq('id', authData.user.id).maybeSingle()
      ]);

      const roleLower = String(userProfile?.role || authData.user.app_metadata?.role || '').toLowerCase();
      const isSuperAdmin =
        BRANCH_SUPER_ADMIN_EMAILS.has(userEmailLower) ||
        Boolean(callerInst?.is_super_admin) ||
        roleLower === 'super_admin' ||
        roleLower === 'manager';
      const isMainAdmin =
        roleLower === 'madrasah_admin' && userProfile?.institution_id === parentInst.id;
      const isDirectOwner =
        parentInst.id === authData.user.id ||
        (Boolean(parentInst.email) &&
          Boolean(userEmailLower) &&
          String(parentInst.email).trim().toLowerCase() === userEmailLower);

      if (!isSuperAdmin && !isMainAdmin && !isDirectOwner) {
        return { ok: false as const, status: 403, error: 'এই কাজের জন্য মেইন অ্যাকাউন্টের অ্যাডমিন অনুমতি প্রয়োজন।' };
      }

      return { ok: true as const, userId: authData.user.id, parentInst, parseCfg };
    };

    // 7. GET METADATA FOR ZERO-BALANCE STUDENT TRANSFER (Main -> Branch)
    if (action === 'get-transfer-metadata') {
      const { parent_institution_id, target_branch_id } = req.body || {};
      if (!parent_institution_id || typeof parent_institution_id !== 'string') {
        return res.status(400).json({ error: 'parent_institution_id is required' });
      }

      const authCheck = await verifyMainAccountAdmin(parent_institution_id);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Fetch Main Account academic years, classes & active students
      const [
        { data: sourceYears, error: sayErr },
        { data: sourceClasses, error: scErr },
        { data: sourceStudents, error: ssErr }
      ] = await Promise.all([
        supabase
          .from('academic_years')
          .select('id, year_name, start_date, end_date, status')
          .eq('institution_id', parent_institution_id)
          .order('start_date', { ascending: false }),
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', parent_institution_id)
          .order('sort_order', { ascending: true })
          .order('class_name', { ascending: true }),
        supabase
          .from('students')
          .select('id, student_name, name_en, roll, class_id, guardian_name, guardian_phone, academic_year_id, photo_url, is_active')
          .eq('institution_id', parent_institution_id)
          .neq('is_active', false)
          .order('roll', { ascending: true })
          .order('student_name', { ascending: true })
      ]);

      if (sayErr) throw sayErr;
      if (scErr) throw scErr;

      let resolvedSourceStudents = sourceStudents;
      if (ssErr) {
        const msg = String(ssErr.message || '');
        const isMissingCol =
          ssErr.code === '42703' ||
          ssErr.code === 'PGRST204' ||
          /column .* does not exist|Could not find the .* column/i.test(msg);
        if (!isMissingCol) throw ssErr;

        const { data: fallbackStudents, error: fallbackErr } = await supabase
          .from('students')
          .select('id, student_name, roll, class_id, guardian_name, guardian_phone, academic_year_id, is_active')
          .eq('institution_id', parent_institution_id)
          .neq('is_active', false)
          .order('roll', { ascending: true })
          .order('student_name', { ascending: true });
        if (fallbackErr) throw fallbackErr;
        resolvedSourceStudents = fallbackStudents as any;
      }

      const sourceAcademicYears = sourceYears || [];
      const parentCfg = authCheck.parseCfg(authCheck.parentInst.config_json);
      const activeSourceYear =
        sourceAcademicYears.find((y: any) => y.status === 'active') ||
        sourceAcademicYears.find((y: any) => y.id === parentCfg.active_academic_year_id) ||
        sourceAcademicYears[0] ||
        null;
      const sourceActiveYearId = activeSourceYear ? activeSourceYear.id : null;

      let targetAcademicYears: any[] = [];
      let targetClasses: any[] = [];
      let targetActiveYearId: string | null = null;

      if (target_branch_id && typeof target_branch_id === 'string') {
        const { data: branchInst, error: bErr } = await supabase
          .from('institutions')
          .select('id, name, config_json, status, is_active')
          .eq('id', target_branch_id)
          .maybeSingle();

        if (bErr || !branchInst) {
          return res.status(404).json({ error: 'নির্বাচিত শাখা খুঁজে পাওয়া যায়নি।' });
        }

        const branchCfg = authCheck.parseCfg(branchInst.config_json);
        if (branchCfg.parent_institution_id !== parent_institution_id) {
          return res.status(403).json({ error: 'নির্বাচিত শাখাটি এই মূল প্রতিষ্ঠানের অন্তর্গত নয়।' });
        }

        const [{ data: branchYears, error: byErr }, { data: branchClasses, error: bcErr }, { data: branchStudents }] =
          await Promise.all([
            supabase
              .from('academic_years')
              .select('id, year_name, start_date, end_date, status')
              .eq('institution_id', target_branch_id)
              .order('start_date', { ascending: false }),
            supabase
              .from('classes')
              .select('id, class_name, sort_order')
              .eq('institution_id', target_branch_id)
              .order('sort_order', { ascending: true })
              .order('class_name', { ascending: true }),
            supabase
              .from('students')
              .select('class_id')
              .eq('institution_id', target_branch_id)
              .neq('is_active', false)
          ]);

        if (byErr) throw byErr;
        if (bcErr) throw bcErr;

        const branchCountByClass: Record<string, number> = {};
        (branchStudents || []).forEach((s: any) => {
          if (s.class_id) {
            branchCountByClass[s.class_id] = (branchCountByClass[s.class_id] || 0) + 1;
          }
        });

        targetAcademicYears = branchYears || [];
        targetClasses = (branchClasses || []).map((c: any) => ({
          ...c,
          studentCount: branchCountByClass[c.id] || 0
        }));

        const activeYear =
          targetAcademicYears.find((y: any) => y.status === 'active') ||
          targetAcademicYears.find((y: any) => y.id === branchCfg.active_academic_year_id) ||
          targetAcademicYears[0] ||
          null;
        targetActiveYearId = activeYear ? activeYear.id : null;
      }

      return res.status(200).json({
        success: true,
        sourceAcademicYears,
        sourceActiveYearId,
        sourceClasses: sourceClasses || [],
        sourceStudents: resolvedSourceStudents || [],
        targetAcademicYears,
        targetClasses,
        targetActiveYearId
      });
    }

    // 8. ZERO-BALANCE STUDENT TRANSFER (Single-Copy: Fresh Create in Branch -> Permanent Delete from Main)
    if (action === 'transfer-students') {
      const {
        parent_institution_id,
        target_branch_id,
        target_academic_year_id,
        class_mapping_mode = 'auto_match',
        target_class_id,
        new_class_name,
        student_ids,
        zero_balance_start_month,
        roll_strategy = 'next_sequential'
      } = req.body || {};

      if (!parent_institution_id || typeof parent_institution_id !== 'string') {
        return res.status(400).json({ error: 'parent_institution_id is required' });
      }
      if (!target_branch_id || typeof target_branch_id !== 'string') {
        return res.status(400).json({ error: 'টার্গেট শাখা নির্বাচন করুন।' });
      }
      if (target_branch_id === parent_institution_id) {
        return res.status(400).json({ error: 'মেইন অ্যাকাউন্ট থেকে মেইন অ্যাকাউন্টে ট্রান্সফার করা যাবে না।' });
      }
      if (!target_academic_year_id || typeof target_academic_year_id !== 'string') {
        return res.status(400).json({ error: 'টার্গেট শাখার শিক্ষাবর্ষ নির্বাচন করুন।' });
      }
      if (!Array.isArray(student_ids) || student_ids.length === 0) {
        return res.status(400).json({ error: 'অন্তত একজন শিক্ষার্থী নির্বাচন করুন।' });
      }

      const uniqueStudentIds = Array.from(
        new Set(student_ids.filter((id: any) => typeof id === 'string' && id.trim().length > 0))
      );
      if (uniqueStudentIds.length === 0) {
        return res.status(400).json({ error: 'সঠিক শিক্ষার্থী আইডি পাওয়া যায়নি।' });
      }
      if (uniqueStudentIds.length > 500) {
        return res.status(400).json({ error: 'একবারে সর্বোচ্চ ৫০০ জন শিক্ষার্থী ট্রান্সফার করা যাবে।' });
      }

      const normalizedRollStrategy =
        roll_strategy === 'keep_or_next' ? 'keep_or_next' : 'next_sequential';

      const authCheck = await verifyMainAccountAdmin(parent_institution_id);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }

      // Verify target branch ownership & active state
      const { data: branchInst, error: branchErr } = await supabase
        .from('institutions')
        .select('id, name, config_json, status, is_active')
        .eq('id', target_branch_id)
        .maybeSingle();

      if (branchErr || !branchInst) {
        return res.status(404).json({ error: 'টার্গেট শাখা খুঁজে পাওয়া যায়নি।' });
      }
      const branchCfg = authCheck.parseCfg(branchInst.config_json);
      if (branchCfg.parent_institution_id !== parent_institution_id) {
        return res.status(403).json({ error: 'নির্বাচিত শাখাটি এই মূল প্রতিষ্ঠানের অন্তর্গত নয়।' });
      }
      if (branchInst.status === 'suspended' || branchInst.is_active === false) {
        return res.status(400).json({ error: 'নিষ্ক্রিয় বা সাসপেন্ডেড শাখায় শিক্ষার্থী ট্রান্সফার করা যাবে না।' });
      }

      // Verify target academic year belongs to target branch
      const { data: targetYearRow, error: tyErr } = await supabase
        .from('academic_years')
        .select('id, year_name, start_date, end_date')
        .eq('id', target_academic_year_id)
        .eq('institution_id', target_branch_id)
        .maybeSingle();

      if (tyErr || !targetYearRow) {
        return res.status(400).json({ error: 'নির্বাচিত শিক্ষাবর্ষটি এই শাখার সাথে মিলছে না।' });
      }

      // Validate zero-balance start month (YYYY-MM)
      const now = new Date();
      const todayDateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(now);
      const defaultMonth = todayDateStr.slice(0, 7);
      const startMonth =
        typeof zero_balance_start_month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(zero_balance_start_month.trim())
          ? zero_balance_start_month.trim()
          : defaultMonth;
      const accStartTag = `[ACC_START:${startMonth}-01]`;

      // Validate class mapping mode
      if (!['existing', 'auto_match', 'create_new'].includes(class_mapping_mode)) {
        return res.status(400).json({ error: 'সঠিক ক্লাস ম্যাপিং পদ্ধতি নির্বাচন করুন।' });
      }
      if (class_mapping_mode === 'existing' && (!target_class_id || typeof target_class_id !== 'string')) {
        return res.status(400).json({ error: 'টার্গেট শাখার একটি ক্লাস নির্বাচন করুন।' });
      }
      if (class_mapping_mode === 'create_new' && (!new_class_name || !String(new_class_name).trim())) {
        return res.status(400).json({ error: 'নতুন ক্লাসের নাম লিখুন।' });
      }

      // Fetch authoritative source students strictly scoped to parent_institution_id
      const { data: sourceStudents, error: fetchStudErr } = await supabase
        .from('students')
        .select('*')
        .eq('institution_id', parent_institution_id)
        .in('id', uniqueStudentIds);

      if (fetchStudErr) throw fetchStudErr;
      if (!sourceStudents || sourceStudents.length === 0) {
        return res.status(404).json({ error: 'নির্বাচিত শিক্ষার্থীরা মেইন অ্যাকাউন্টে খুঁজে পাওয়া যায়নি (সম্ভবত ইতিমধ্যেই ট্রান্সফার হয়ে গেছে)।' });
      }

      // Fetch source & target classes
      const [{ data: sourceClasses }, { data: targetClasses, error: tcErr }] = await Promise.all([
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', parent_institution_id),
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', target_branch_id)
          .order('sort_order', { ascending: true })
      ]);

      if (tcErr) throw tcErr;

      const sourceClassMap = new Map<string, { id: string; class_name: string; sort_order?: number | null }>();
      (sourceClasses || []).forEach((c: any) => sourceClassMap.set(c.id, c));

      const targetClassById = new Map<string, { id: string; class_name: string; sort_order?: number | null }>();
      const targetClassByName = new Map<string, { id: string; class_name: string; sort_order?: number | null }>();
      let maxBranchSortOrder = 0;

      (targetClasses || []).forEach((c: any) => {
        targetClassById.set(c.id, c);
        if (c.class_name) {
          targetClassByName.set(String(c.class_name).trim().toLowerCase(), c);
        }
        const so = Number(c.sort_order || 0);
        if (so > maxBranchSortOrder) maxBranchSortOrder = so;
      });

      const createdClasses: Array<{ id: string; class_name: string }> = [];

      const ensureTargetClassByName = async (rawName: string, preferredSortOrder?: number | null) => {
        const cleanName = String(rawName || '').trim().slice(0, 120) || 'সাধারণ ক্লাস';
        const key = cleanName.toLowerCase();
        const existing = targetClassByName.get(key);
        if (existing) return existing;

        maxBranchSortOrder += 1;
        const sortOrderToUse =
          preferredSortOrder != null && Number.isFinite(Number(preferredSortOrder))
            ? Number(preferredSortOrder)
            : maxBranchSortOrder;

        const { data: created, error: createClsErr } = await supabase
          .from('classes')
          .insert({
            institution_id: target_branch_id,
            class_name: cleanName,
            sort_order: sortOrderToUse
          })
          .select('id, class_name, sort_order')
          .single();

        if (createClsErr || !created) {
          throw new Error(`শাখায় "${cleanName}" ক্লাস তৈরি করতে ব্যর্থ: ${createClsErr?.message || 'Unknown error'}`);
        }

        targetClassById.set(created.id, created);
        targetClassByName.set(key, created);
        createdClasses.push({ id: created.id, class_name: created.class_name });
        return created;
      };

      // Resolve target class for each student before mutating students
      let fixedTargetClass: { id: string; class_name: string } | null = null;
      if (class_mapping_mode === 'existing') {
        const found = targetClassById.get(target_class_id);
        if (!found) {
          return res.status(400).json({ error: 'নির্বাচিত ক্লাসটি টার্গেট শাখায় পাওয়া যায়নি।' });
        }
        fixedTargetClass = found;
      } else if (class_mapping_mode === 'create_new') {
        fixedTargetClass = await ensureTargetClassByName(String(new_class_name).trim());
      }

      const studentTargetClassMap = new Map<string, { id: string; class_name: string }>();
      for (const st of sourceStudents) {
        if (fixedTargetClass) {
          studentTargetClassMap.set(st.id, fixedTargetClass);
        } else {
          const srcCls = st.class_id ? sourceClassMap.get(st.class_id) : null;
          const resolved = await ensureTargetClassByName(
            srcCls?.class_name || 'সাধারণ ক্লাস',
            srcCls?.sort_order
          );
          studentTargetClassMap.set(st.id, resolved);
        }
      }

      // Fetch existing students in target classes for roll allocation + duplicate guard
      const resolvedClassIds = Array.from(
        new Set(Array.from(studentTargetClassMap.values()).map((c) => c.id))
      );

      let existingTargetStudents: any[] = [];
      {
        const { data: extRows, error: extErr } = await supabase
          .from('students')
          .select('id, class_id, roll, student_name, guardian_phone, is_active')
          .eq('institution_id', target_branch_id)
          .in('class_id', resolvedClassIds);
        if (!extErr && extRows) {
          existingTargetStudents = extRows;
        } else {
          const { data: fallbackRows } = await supabase
            .from('students')
            .select('id, class_id, roll, student_name, guardian_phone')
            .eq('institution_id', target_branch_id)
            .in('class_id', resolvedClassIds);
          existingTargetStudents = fallbackRows || [];
        }
      }

      const normalizeNameKey = (val: any): string =>
        String(val || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const normalizePhoneKey = (val: any): string => {
        const digits = String(val || '').replace(/\D/g, '');
        return digits.length > 10 ? digits.slice(-10) : digits;
      };
      const makeDuplicateKey = (classId: string, name: any, phone: any): string | null => {
        const n = normalizeNameKey(name);
        const p = normalizePhoneKey(phone);
        if (!n || !p) return null;
        return `${classId}::${n}::${p}`;
      };

      const existingTargetIds = new Set<string>();
      const existingTargetDuplicateKeys = new Set<string>();
      const usedRollsByClass: Record<string, Set<number>> = {};
      const maxRollByClass: Record<string, number> = {};
      resolvedClassIds.forEach((cid) => {
        usedRollsByClass[cid] = new Set<number>();
        maxRollByClass[cid] = 0;
      });

      existingTargetStudents.forEach((s: any) => {
        if (s.id) existingTargetIds.add(String(s.id));
        const cid = s.class_id;
        const r = Number(s.roll);
        if (cid && Number.isInteger(r) && r > 0) {
          if (!usedRollsByClass[cid]) usedRollsByClass[cid] = new Set<number>();
          usedRollsByClass[cid].add(r);
          if (r > (maxRollByClass[cid] || 0)) {
            maxRollByClass[cid] = r;
          }
        }
        if (cid && s.is_active !== false) {
          const dupKey = makeDuplicateKey(cid, s.student_name, s.guardian_phone);
          if (dupKey) existingTargetDuplicateKeys.add(dupKey);
        }
      });

      // Optional fresh registration number generator when target branch has a configured registration prefix/pattern
      const rawRegPattern =
        typeof branchCfg.registration_pattern === 'string' && branchCfg.registration_pattern.trim()
          ? branchCfg.registration_pattern.trim()
          : typeof branchCfg.registration_prefix === 'string' && branchCfg.registration_prefix.trim()
          ? branchCfg.registration_prefix.trim()
          : typeof branchCfg.reg_prefix === 'string' && branchCfg.reg_prefix.trim()
          ? branchCfg.reg_prefix.trim()
          : typeof branchCfg.student_id_prefix === 'string' && branchCfg.student_id_prefix.trim()
          ? branchCfg.student_id_prefix.trim()
          : '';

      let regPrefix = '';
      let regPadLen = 3;
      let nextRegSeq = 1;
      const usedBranchRegNos = new Set<string>();

      if (rawRegPattern) {
        const patternMatch = rawRegPattern.match(/^(.*?)([0-9]+)$/);
        if (patternMatch) {
          regPrefix = patternMatch[1];
          regPadLen = Math.max(1, patternMatch[2].length);
          nextRegSeq = Math.max(1, parseInt(patternMatch[2], 10) || 1);
        } else {
          regPrefix = rawRegPattern;
          regPadLen = 3;
          nextRegSeq = 1;
        }

        try {
          const { data: branchRegRows } = await supabase
            .from('students')
            .select('registration_number')
            .eq('institution_id', target_branch_id)
            .not('registration_number', 'is', null);

          (branchRegRows || []).forEach((row: any) => {
            const val = String(row.registration_number || '').trim();
            if (!val) return;
            usedBranchRegNos.add(val.toLowerCase());
            if (val.startsWith(regPrefix)) {
              const tail = val.slice(regPrefix.length);
              if (/^\d+$/.test(tail)) {
                const n = parseInt(tail, 10);
                if (Number.isFinite(n) && n >= nextRegSeq) {
                  nextRegSeq = n + 1;
                }
              }
            }
          });
        } catch {
          // registration_number column optional; skip pattern lookup if absent
        }
      }

      const allocateFreshRegistrationNumber = (): string | null => {
        if (!regPrefix) return null;
        let candidate = `${regPrefix}${String(nextRegSeq).padStart(regPadLen, '0')}`;
        while (usedBranchRegNos.has(candidate.toLowerCase())) {
          nextRegSeq += 1;
          candidate = `${regPrefix}${String(nextRegSeq).padStart(regPadLen, '0')}`;
        }
        usedBranchRegNos.add(candidate.toLowerCase());
        nextRegSeq += 1;
        return candidate;
      };

      const allocateRoll = (targetClassId: string, originalRoll: any): number => {
        const used = usedRollsByClass[targetClassId] || (usedRollsByClass[targetClassId] = new Set<number>());
        const parsedOrig = Number(originalRoll);
        if (
          normalizedRollStrategy === 'keep_or_next' &&
          Number.isInteger(parsedOrig) &&
          parsedOrig > 0 &&
          !used.has(parsedOrig)
        ) {
          used.add(parsedOrig);
          if (parsedOrig > (maxRollByClass[targetClassId] || 0)) {
            maxRollByClass[targetClassId] = parsedOrig;
          }
          return parsedOrig;
        }

        let candidate = (maxRollByClass[targetClassId] || 0) + 1;
        while (used.has(candidate)) {
          candidate += 1;
        }
        used.add(candidate);
        maxRollByClass[targetClassId] = candidate;
        return candidate;
      };

      // Allowlist of core personal & family identity fields preserved in [ADM_EXTRA:...]
      const ALLOWED_PERSONAL_EXTRA_KEYS = new Set([
        'father_name',
        'father_occupation',
        'father_nid',
        'mother_name',
        'mother_occupation',
        'mother_nid',
        'guardian_relation',
        'gender',
        'nationality',
        'religion',
        'whatsapp_number',
        'emergency_phone',
        'permanent_address',
        'village',
        'post_office',
        'upazila',
        'district',
        'nid',
        'birth_reg_no',
        'birth_certificate_no',
        'blood_group',
        'department',
        'residential_status'
      ]);

      // Sanitize student notes: strip old [ACC_START:...], retain ONLY personal/family identity inside [ADM_EXTRA:...], add fresh [ACC_START:YYYY-MM-01]
      const buildZeroBalanceNotes = (rawNotes: any): string => {
        let cleaned = typeof rawNotes === 'string' ? rawNotes : '';
        cleaned = cleaned.replace(/\[ACC_START:.*?\]/g, '').trim();

        const admPrefix = '[ADM_EXTRA:';
        const startIdx = cleaned.indexOf(admPrefix);
        if (startIdx !== -1) {
          const contentStart = startIdx + admPrefix.length;
          const closingObjIdx = cleaned.indexOf('}]', contentStart);
          const closingBracketIdx = cleaned.indexOf(']', contentStart);

          let jsonStr = '';
          let tagEndIdx = -1;

          if (closingObjIdx !== -1) {
            jsonStr = cleaned.slice(contentStart, closingObjIdx + 1).trim();
            tagEndIdx = closingObjIdx + 2;
          } else if (closingBracketIdx !== -1) {
            jsonStr = cleaned.slice(contentStart, closingBracketIdx).trim();
            tagEndIdx = closingBracketIdx + 1;
          }

          if (tagEndIdx !== -1) {
            let parsed: any = null;
            try {
              parsed = JSON.parse(jsonStr);
            } catch {
              const braceStart = cleaned.indexOf('{', contentStart);
              if (braceStart !== -1) {
                let depth = 0;
                let inString = false;
                let escaped = false;
                for (let i = braceStart; i < cleaned.length; i++) {
                  const ch = cleaned[i];
                  if (inString) {
                    if (escaped) {
                      escaped = false;
                    } else if (ch === '\\') {
                      escaped = true;
                    } else if (ch === '"') {
                      inString = false;
                    }
                  } else {
                    if (ch === '"') {
                      inString = true;
                    } else if (ch === '{') {
                      depth += 1;
                    } else if (ch === '}') {
                      depth -= 1;
                      if (depth === 0) {
                        const nextBracket = cleaned.indexOf(']', i + 1);
                        if (nextBracket !== -1) {
                          try {
                            parsed = JSON.parse(cleaned.slice(braceStart, i + 1));
                            tagEndIdx = nextBracket + 1;
                          } catch {
                            parsed = null;
                          }
                        }
                        break;
                      }
                    }
                  }
                }
              }
            }

            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const sanitizedExtra: Record<string, any> = {};
              for (const [k, v] of Object.entries(parsed)) {
                if (ALLOWED_PERSONAL_EXTRA_KEYS.has(k) && v !== undefined && v !== null && String(v).trim() !== '') {
                  sanitizedExtra[k] = v;
                }
              }
              const before = cleaned.slice(0, startIdx).trim();
              const after = cleaned.slice(tagEndIdx).trim();
              const hasKeys = Object.keys(sanitizedExtra).length > 0;
              const rebuiltTag = hasKeys ? `[ADM_EXTRA:${JSON.stringify(sanitizedExtra)}]` : '';
              cleaned = [before, rebuiltTag, after].filter(Boolean).join('\n');
            }
          }
        }

        return cleaned ? `${cleaned}\n${accStartTag}` : accStartTag;
      };

      // Historical cash tables: NEVER delete historical cash amounts! Only detach nullable student_id FK so student deletion succeeds cleanly.
      const historicalFinancialTables = ['ledger', 'transactions'];
      const detachHistoricalFinancialLinks = async (studentId: string) => {
        await Promise.all(
          historicalFinancialTables.map(async (table) => {
            try {
              await supabase.from(table).update({ student_id: null }).eq('student_id', studentId);
            } catch {
              // ignore when table or student_id column does not exist
            }
          })
        );
      };

      // Dependent operational tables linked to student_id in Main Account
      const studentDependentTables = [
        'attendance',
        'attendance_logs',
        'biometric_logs',
        'fees',
        'student_fee_settings',
        'exam_marks',
        'befaq_exam_marks',
        'befaq_results',
        'hifz_records',
        'hostel_allocations',
        'hostel_leaves',
        'hostel_meal_logs',
        'library_issues',
        'app_notifications',
        'student_sponsorships',
        'promotion_logs',
        'student_diaries',
        'diaries',
        'messages',
        'call_signals'
      ];

      const deleteSourceDependentRecords = async (studentId: string) => {
        await Promise.all(
          studentDependentTables.map(async (table) => {
            try {
              await supabase.from(table).delete().eq('student_id', studentId);
            } catch {
              // ignore optional tables that may not exist in all deployments
            }
          })
        );
      };

      // Sort source students by roll ascending for clean sequential numbering
      const orderedStudents = [...sourceStudents].sort((a: any, b: any) => {
        const ra = Number(a.roll ?? 999999);
        const rb = Number(b.roll ?? 999999);
        if (ra !== rb) return ra - rb;
        return String(a.student_name || '').localeCompare(String(b.student_name || ''));
      });

      const transferred: Array<{
        old_id: string;
        new_id: string;
        student_name: string;
        target_class_name: string;
        new_roll: number;
        new_registration_number: string | null;
      }> = [];
      const failed: Array<{
        student_id: string;
        student_name: string;
        reason: string;
      }> = [];

      const nowIso = new Date().toISOString();

      // Safe Single-Copy Flow: Duplicate Check -> Create Fresh Student in Branch -> Detach Financial FKs -> Delete from Main (with Rollback)
      for (const srcStudent of orderedStudents) {
        const targetClass = studentTargetClassMap.get(srcStudent.id);
        if (!targetClass) {
          failed.push({
            student_id: srcStudent.id,
            student_name: srcStudent.student_name || 'Unknown',
            reason: 'টার্গেট ক্লাস নির্ধারণ করা যায়নি।'
          });
          continue;
        }

        // Idempotency / duplicate guard: prevent accidental double-click or retry from creating duplicates in target branch
        const dupKey = makeDuplicateKey(targetClass.id, srcStudent.student_name, srcStudent.guardian_phone);
        if (existingTargetIds.has(String(srcStudent.id)) || (dupKey && existingTargetDuplicateKeys.has(dupKey))) {
          failed.push({
            student_id: srcStudent.id,
            student_name: srcStudent.student_name || 'Unknown',
            reason: 'এই শিক্ষার্থী ইতিমধ্যেই টার্গেট শাখার নির্বাচিত ক্লাসে রয়েছে (ডুপ্লিকেট রোধ করা হয়েছে)।'
          });
          continue;
        }

        const newStudentId = crypto.randomUUID();
        const allocatedRoll = allocateRoll(targetClass.id, srcStudent.roll);
        const freshRegistrationNo = allocateFreshRegistrationNumber();

        // Clone authoritative personal/family columns from source row and reset all operational & admission fields
        const insertPayload: Record<string, any> = { ...srcStudent };
        delete insertPayload.id;
        delete insertPayload.created_at;
        delete insertPayload.updated_at;

        insertPayload.id = newStudentId;
        insertPayload.institution_id = target_branch_id;
        insertPayload.class_id = targetClass.id;
        insertPayload.academic_year_id = target_academic_year_id;
        insertPayload.roll = allocatedRoll;
        insertPayload.notes = buildZeroBalanceNotes(srcStudent.notes);
        if ('is_active' in srcStudent) insertPayload.is_active = true;
        if ('created_at' in srcStudent) insertPayload.created_at = nowIso;

        // Fresh "new student" resets (only touch columns that actually exist on the students table)
        if ('admission_date' in insertPayload) insertPayload.admission_date = todayDateStr;
        if ('registration_number' in insertPayload) insertPayload.registration_number = freshRegistrationNo;
        if ('admission_number' in insertPayload) insertPayload.admission_number = null;
        if ('sub_class_id' in insertPayload) insertPayload.sub_class_id = null;
        if ('sponsor_id' in insertPayload) insertPayload.sponsor_id = null;
        if ('biometric_id' in insertPayload) insertPayload.biometric_id = null;
        if ('room_id' in insertPayload) insertPayload.room_id = null;
        if ('bed_id' in insertPayload) insertPayload.bed_id = null;
        if ('previous_due' in insertPayload) insertPayload.previous_due = 0;
        if ('discount' in insertPayload) insertPayload.discount = 0;
        if ('scholarship' in insertPayload) insertPayload.scholarship = 0;

        try {
          // Step A: Create fresh zero-balance student in Target Branch FIRST
          const { data: createdRow, error: insErr } = await supabase
            .from('students')
            .insert(insertPayload)
            .select('id')
            .single();

          if (insErr || !createdRow?.id) {
            failed.push({
              student_id: srcStudent.id,
              student_name: srcStudent.student_name || 'Unknown',
              reason: insErr?.message || 'শাখায় শিক্ষার্থী তৈরি করতে ব্যর্থ হয়েছে।'
            });
            continue;
          }

          // Step B: Detach nullable student_id links in historical ledger/transactions FIRST (preserves Main Account cash history & prevents FK/cascade issues)
          await detachHistoricalFinancialLinks(srcStudent.id);

          // Step C: Permanently delete source student from Main Account
          let { error: delErr } = await supabase
            .from('students')
            .delete()
            .eq('id', srcStudent.id)
            .eq('institution_id', parent_institution_id);

          if (!delErr) {
            // Sweep any remaining rows in non-FK-constrained operational tables
            await deleteSourceDependentRecords(srcStudent.id);
          } else if (delErr.code === '23503') {
            // FK constraint rejected direct deletion; clean operational records + detach financial links again, then retry delete
            await deleteSourceDependentRecords(srcStudent.id);
            await detachHistoricalFinancialLinks(srcStudent.id);
            const retryResult = await supabase
              .from('students')
              .delete()
              .eq('id', srcStudent.id)
              .eq('institution_id', parent_institution_id);
            delErr = retryResult.error;
          }

          if (delErr) {
            // Rollback newly created branch student so the student NEVER exists in both places
            await supabase
              .from('students')
              .delete()
              .eq('id', createdRow.id)
              .eq('institution_id', target_branch_id);

            failed.push({
              student_id: srcStudent.id,
              student_name: srcStudent.student_name || 'Unknown',
              reason: `মেইন অ্যাকাউন্ট থেকে অপসারণ ব্যর্থ হওয়ায় ট্রান্সফার রোলব্যাক করা হয়েছে: ${delErr.message}`
            });
            continue;
          }

          if (dupKey) existingTargetDuplicateKeys.add(dupKey);
          existingTargetIds.add(createdRow.id);

          transferred.push({
            old_id: srcStudent.id,
            new_id: createdRow.id,
            student_name: srcStudent.student_name || '',
            target_class_name: targetClass.class_name,
            new_roll: allocatedRoll,
            new_registration_number: 'registration_number' in insertPayload ? freshRegistrationNo : null
          });
        } catch (stErr: any) {
          failed.push({
            student_id: srcStudent.id,
            student_name: srcStudent.student_name || 'Unknown',
            reason: stErr?.message || 'অপ্রত্যাশিত ত্রুটি ঘটেছে।'
          });
        }
      }

      const distinctTargetClassNames = Array.from(new Set(transferred.map((t) => t.target_class_name)));
      const targetClassNameSummary =
        distinctTargetClassNames.length === 1
          ? distinctTargetClassNames[0]
          : distinctTargetClassNames.join(', ');
      const transferredIds = transferred.map((t) => t.old_id);

      return res.status(200).json({
        success: transferred.length > 0,
        transferredCount: transferred.length,
        failedCount: failed.length,
        transferredIds,
        createdClasses,
        transferred,
        failed,
        targetBranchName: branchInst.name,
        targetClassName: targetClassNameSummary,
        targetAcademicYearName: targetYearRow.year_name,
        zeroBalanceStartMonth: startMonth,
        message:
          failed.length === 0
            ? `${transferred.length} জন শিক্ষার্থী মেইন অ্যাকাউন্ট থেকে স্থায়ীভাবে মুছে "${branchInst.name}" শাখায় নতুন শিক্ষার্থী হিসেবে যুক্ত হয়েছে।`
            : `${transferred.length} জন শিক্ষার্থী ট্রান্সফার হয়েছে এবং ${failed.length} জনের ক্ষেত্রে সমস্যা হয়েছে।`
      });
    }

    return res.status(400).json({ error: 'Invalid action' });
  } catch (err: any) {
    console.error('Branches API error:', err);
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
}
