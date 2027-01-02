
import { getSupabaseAdmin } from '../lib/supabase-admin.js';

let lastVoiceRefundAudit = 0;
const serverAdminCache = {
  globalStats: { data: null as any, timestamp: 0 },
  institutions: { data: null as any, timestamp: 0 },
  inactiveInstitutions: { data: null as any, timestamp: 0 },
  invalidate() {
    this.globalStats.data = null;
    this.globalStats.timestamp = 0;
    this.institutions.data = null;
    this.institutions.timestamp = 0;
    this.inactiveInstitutions.data = null;
    this.inactiveInstitutions.timestamp = 0;
  }
};
const SERVER_CACHE_TTL = 120 * 1000; // 2 minutes TTL to prevent statement timeout & connection pool exhaustion
const serverAwajVoicesCache = { data: null as any[] | null, timestamp: 0 };
const SERVER_AWAJ_VOICES_TTL = 5 * 60 * 1000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const slimInstitutionConfig = (rawCfg: any, fallbackCode?: string): Record<string, any> => {
  const cfg = parseConfigJson(rawCfg);
  const slim: Record<string, any> = {};
  const code = cfg.institute_code ?? fallbackCode;
  if (code !== undefined && code !== null && code !== '') slim.institute_code = code;
  if (Array.isArray(cfg.paid_months)) slim.paid_months = cfg.paid_months;
  if (cfg.manual_activation_month !== undefined) slim.manual_activation_month = cfg.manual_activation_month;
  if (cfg.parent_institution_id !== undefined) slim.parent_institution_id = cfg.parent_institution_id;
  if (cfg.is_branch !== undefined) slim.is_branch = cfg.is_branch;
  if (cfg.package_name !== undefined) slim.package_name = cfg.package_name;
  if (cfg.package_rate !== undefined) slim.package_rate = cfg.package_rate;
  if (cfg.subscription_type !== undefined) slim.subscription_type = cfg.subscription_type;
  if (cfg.student_limit !== undefined) slim.student_limit = cfg.student_limit;
  if (cfg.branch_limit !== undefined) slim.branch_limit = cfg.branch_limit;
  return slim;
};

const fetchAllRows = async <T = any>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> => {
  const pageSize = 1000;
  let from = 0;
  const all: T[] = [];
  while (true) {
    const { data, error } = await buildQuery(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
};

const getDhakaMonthKey = (dateInput: string | Date): string => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const dhakaMs = d.getTime() + 6 * 60 * 60 * 1000;
  const dhakaDate = new Date(dhakaMs);
  return `${dhakaDate.getUTCFullYear()}-${String(dhakaDate.getUTCMonth() + 1).padStart(2, '0')}`;
};

const parseConfigJson = (cfg: any): Record<string, any> => {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try {
      const parsed = JSON.parse(cfg);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof cfg === 'object' ? { ...cfg } : {};
};

const normalizeBdPhone = (raw: unknown): string => {
  if (raw === null || raw === undefined) return '';
  const bnDigits = '০১২৩৪৫৬৭৮৯';
  const ascii = String(raw).replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
  let digits = ascii.replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    digits = digits.slice(2);
  } else if (digits.startsWith('88001') && digits.length === 14) {
    digits = digits.slice(3);
  } else if (digits.length === 10 && digits.startsWith('1')) {
    digits = `0${digits}`;
  }
  if (!digits || digits === '00000000000') return '';
  return digits;
};

const computeSubscriptionEndFromMonths = (paidMonths: string[]): string | null => {
  if (!Array.isArray(paidMonths) || paidMonths.length === 0) return null;
  const sorted = [...paidMonths].filter(Boolean).sort();
  const lastMonthStr = sorted[sorted.length - 1];
  const parts = String(lastMonthStr).split('-').map(Number);
  if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  const lastDay = new Date(parts[0], parts[1], 0);
  return isNaN(lastDay.getTime()) ? null : lastDay.toISOString();
};

const pickLaterSubscriptionEnd = (
  existingEnd?: string | null,
  computedEnd?: string | null
): string | null => {
  const cleanExisting = existingEnd ? String(existingEnd).trim() : '';
  const cleanComputed = computedEnd ? String(computedEnd).trim() : '';
  if (!cleanComputed) return cleanExisting || null;
  if (!cleanExisting) return cleanComputed;
  const existingMs = Date.parse(cleanExisting);
  const computedMs = Date.parse(cleanComputed);
  if (Number.isNaN(existingMs)) return cleanComputed;
  if (Number.isNaN(computedMs)) return cleanExisting;
  return computedMs > existingMs ? cleanComputed : cleanExisting;
};

const normalizeModulesConfig = (rawModules: any): Record<string, boolean> | undefined => {
  if (!rawModules || typeof rawModules !== 'object' || Array.isArray(rawModules)) {
    return undefined;
  }
  const normalized: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(rawModules)) {
    if (key === 'sensitive' || key === 'donations') continue;
    normalized[key] = Boolean(val);
  }
  if (normalized.exam !== undefined) {
    const examEnabled = Boolean(normalized.exam);
    normalized.exam = examEnabled;
    normalized.results = examEnabled;
    normalized.admit_card = examEnabled;
    normalized.seat_plan = examEnabled;
    normalized.exam_routine = examEnabled;
  }
  return normalized;
};

const syncChildBranchesWithParentSubscription = async (
  supabase: any,
  rootInstId: string,
  options: {
    configUpdates?: Record<string, any>;
    subscription_end?: string | null;
    is_active?: boolean;
    status?: string;
  }
) => {
  try {
    const { data: childBranches, error: branchErr } = await supabase
      .from('institutions')
      .select('id, is_active, status, config_json, subscription_end')
      .filter('config_json->>parent_institution_id', 'eq', rootInstId);

    if (branchErr || !childBranches || childBranches.length === 0) return;

    const sharedKeys = [
      'paid_months',
      'manual_activation_month',
      'package_name',
      'package_rate',
      'subscription_type',
      'subscription_note',
      'due_amount',
      'student_limit',
      'shared_branch_student_limit'
    ];

    for (const branch of childBranches) {
      const branchCfg = parseConfigJson(branch.config_json);
      const isManuallyRestricted =
        branchCfg.branch_manually_disabled === true || branch.status === 'suspended';

      const nextBranchCfg: Record<string, any> = { ...branchCfg };
      if (options.configUpdates) {
        for (const key of sharedKeys) {
          if (options.configUpdates[key] !== undefined) {
            nextBranchCfg[key] = options.configUpdates[key];
          }
        }
      }

      if (options.is_active === true && !isManuallyRestricted) {
        delete nextBranchCfg.auto_deactivated_month;
        delete nextBranchCfg.auto_deactivated_at;
      }

      const branchPayload: Record<string, any> = {
        config_json: nextBranchCfg
      };

      if (options.subscription_end !== undefined) {
        branchPayload.subscription_end = options.subscription_end;
      }

      if (options.is_active === false) {
        branchPayload.is_active = false;
        if (options.status === 'suspended') {
          branchPayload.status = 'suspended';
        }
      } else if (options.is_active === true && !isManuallyRestricted) {
        branchPayload.is_active = true;
        branchPayload.status =
          options.status && options.status !== 'suspended' ? options.status : 'active';
      }

      await supabase.from('institutions').update(branchPayload).eq('id', branch.id);
    }
  } catch (err) {
    console.warn('Non-fatal error syncing child branches:', err);
  }
};

const isDebitOrRefundTx = (t: any): boolean => {
  const type = (t?.type || '').toLowerCase();
  const desc = (t?.description || '').toLowerCase();
  const txId = (t?.transaction_id || '').toLowerCase();
  return (
    type === 'debit' ||
    desc.includes('refund') ||
    txId.startsWith('correct_voice_') ||
    txId.startsWith('refund_')
  );
};

const isSubscriptionTx = (t: any): boolean => {
  if (isDebitOrRefundTx(t)) return false;
  const mod = (t?.module || '').toLowerCase();
  if (mod === 'subscription') return true;
  if (mod === 'sms' || mod === 'voice' || mod === 'payment') return false;
  const desc = (t?.description || '').toLowerCase();
  return (
    desc.includes('subscription') ||
    desc.includes('package') ||
    desc.includes('renew') ||
    desc.includes('প্যাকেজ') ||
    desc.includes('সাবস্ক্রিপশন') ||
    desc.includes('মাসিক ফি')
  );
};

const isVoiceTx = (t: any): boolean => {
  if (isDebitOrRefundTx(t)) return false;
  const mod = (t?.module || '').toLowerCase();
  if (mod === 'voice') return true;
  if (mod === 'subscription' || mod === 'sms') return false;
  const desc = (t?.description || '').toLowerCase();
  return desc.includes('voice') || desc.includes('ভয়েস');
};

const isSmsTx = (t: any): boolean => {
  if (isDebitOrRefundTx(t)) return false;
  const mod = (t?.module || '').toLowerCase();
  if (mod === 'sms') return true;
  if (mod === 'subscription' || mod === 'voice' || mod === 'payment') return false;
  return !isVoiceTx(t) && !isSubscriptionTx(t);
};

const parseDhakaDateRange = (params: {
  filterMode?: string;
  month?: string;
  year?: string;
  startDate?: string;
  endDate?: string;
}) => {
  const { filterMode, month, year, startDate: customStart, endDate: customEnd } = params;
  const fallbackMonth = getDhakaMonthKey(new Date());

  if (filterMode === 'monthly') {
    const safeMonth = (month && /^\d{4}-\d{2}$/.test(month)) ? month : fallbackMonth;
    const [yStr, mStr] = safeMonth.split('-');
    const yNum = Number(yStr);
    const mNum = Number(mStr);
    const lastDay = new Date(Date.UTC(yNum, mNum, 0)).getUTCDate();
    const startISO = new Date(`${yStr}-${mStr}-01T00:00:00.000+06:00`).toISOString();
    const endISO = new Date(`${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999+06:00`).toISOString();
    return { startISO, endISO, monthStr: safeMonth };
  }

  if (filterMode === 'custom' && customStart && customEnd) {
    const start = customStart <= customEnd ? customStart : customEnd;
    const end = customStart <= customEnd ? customEnd : customStart;
    const startISO = new Date(`${start}T00:00:00.000+06:00`).toISOString();
    const endISO = new Date(`${end}T23:59:59.999+06:00`).toISOString();
    return { startISO, endISO, monthStr: null };
  }

  const safeYear = (year && /^\d{4}$/.test(String(year))) ? String(year) : String(new Date().getUTCFullYear());
  const startISO = new Date(`${safeYear}-01-01T00:00:00.000+06:00`).toISOString();
  const endISO = new Date(`${safeYear}-12-31T23:59:59.999+06:00`).toISOString();
  return { startISO, endISO, monthStr: null };
};

async function autoFixVoiceRefunds(supabase: any) {
  try {
    const now = Date.now();
    // Throttle: Only run at most once per hour to avoid locking Postgres on every admin call
    if (now - lastVoiceRefundAudit < 60 * 60 * 1000) return;
    lastVoiceRefundAudit = now;

    const { data: broadcasts } = await supabase
      .from('voice_broadcasts')
      .select('id, institution_id, estimated_cost, refunded_amount')
      .gt('refunded_amount', 0);

    if (!broadcasts || broadcasts.length === 0) return;

    for (const item of broadcasts) {
      const estCost = Number(item.estimated_cost || 0);
      const refAmount = Number(item.refunded_amount || 0);
      if (refAmount > estCost) {
        const excessAmount = Number((refAmount - estCost).toFixed(2));
        if (excessAmount > 0) {
          const { data: inst } = await supabase
            .from('institutions')
            .select('balance')
            .eq('id', item.institution_id)
            .single();

          if (inst) {
            const currentBal = Number(inst.balance || 0);
            const newBal = Math.max(0, Number((currentBal - excessAmount).toFixed(2)));

            await supabase
              .from('institutions')
              .update({ balance: newBal })
              .eq('id', item.institution_id);

            await supabase.from('transactions').insert({
              institution_id: item.institution_id,
              amount: excessAmount,
              transaction_id: `CORRECT_VOICE_${item.id.slice(0, 8)}_${Date.now()}`,
              sender_phone: 'SYSTEM',
              description: `Voice refund auto-correction: Deducted ${excessAmount} ৳ excess refund`,
              type: 'debit',
              status: 'approved',
              module: 'voice'
            });

            await supabase
              .from('voice_broadcasts')
              .update({ refunded_amount: estCost, is_refunded: true })
              .eq('id', item.id);
          }
        }
      }
    }
  } catch (err) {
    console.error('Auto fix voice refunds error:', err);
  }
}

export default async function handler(req, res) {
  const { method, body, query } = req;
  const action = query.action || body.action;

  if (method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const supabase = getSupabaseAdmin();

    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ error: 'Unauthorized: Missing token' });
    const token = authHeader.replace('Bearer ', '').trim();
    if (!token || token === 'undefined' || token === 'null') {
      return res.status(401).json({ error: 'Unauthorized: Missing token' });
    }

    // Strictly verify JWT via Supabase Auth (never accept unverified decoded payloads)
    const { data: userData, error: userAuthErr } = await supabase.auth.getUser(token);
    if (userAuthErr || !userData?.user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
    }

    const user = userData.user;
    const userId = user.id || '';
    const userEmail = user.email?.trim().toLowerCase() || '';

    if (!userId && !userEmail) {
      return res.status(401).json({ error: 'Unauthorized: Invalid token' });
    }

    const superAdminEmails = [
      'kmibrahim@gmail.com',
      'thedevomix@gmail.com',
      'ibrahimkhan269596@gmail.com',
      'admin@deenora.com'
    ];
    const isSuperAdminEmail = superAdminEmails.includes(userEmail);

    let adminProfile: any = null;
    let userProfile: any = null;

    if (userId) {
      const [{ data: ap }, { data: up }] = await Promise.all([
        supabase.from('institutions').select('is_super_admin').eq('id', userId).maybeSingle(),
        supabase.from('profiles').select('role, permissions, is_active').eq('id', userId).maybeSingle()
      ]);
      adminProfile = ap;
      userProfile = up;
    }

    if (!userProfile && userEmail) {
      const { data: upByEmail } = await supabase
        .from('profiles')
        .select('role, permissions, is_active')
        .eq('email', userEmail)
        .maybeSingle();
      if (upByEmail) userProfile = upByEmail;
    }

    const roleStr = (userProfile?.role || user.app_metadata?.role || '').toString().toLowerCase();
    const isSuperAdmin = isSuperAdminEmail || !!adminProfile?.is_super_admin || roleStr === 'super_admin';
    const isManager = roleStr === 'manager';
    const isMarketer = roleStr === 'marketer';

    if (!isSuperAdmin && userProfile?.is_active === false) {
      return res.status(403).json({ error: 'Forbidden: Account is inactive' });
    }

    if (action === 'get_marketer_dashboard') {
      if (!isMarketer && !isSuperAdmin && !isManager) {
        return res.status(403).json({ error: 'Forbidden: Requires Marketer or Admin role' });
      }
      const targetMarketerId = (isSuperAdmin || isManager) && body.marketer_id ? body.marketer_id : userId;

      const { data: marketerProfile } = await supabase
        .from('profiles')
        .select('id, full_name, permissions')
        .eq('id', targetMarketerId)
        .maybeSingle();

      const defaultCommissionRate = Number(marketerProfile?.permissions?.commission_rate ?? 30);
      const defaultBaseDeduction = Number(marketerProfile?.permissions?.base_deduction ?? 100);

      const { data: allInsts, error: instErr } = await supabase
        .from('institutions')
        .select('id, name, phone, institute_code, created_at, status, is_active, subscription_end, custom_subscription_fee, config_json')
        .eq('is_super_admin', false)
        .neq('name', 'SYSTEM_GLOBAL_INTERNAL')
        .order('created_at', { ascending: false });

      if (instErr) throw instErr;

      const instConfigMap = new Map<string, { rate: number; deduction: number }>();

      const assignedInsts = (allInsts || []).filter((inst: any) => {
        let cfg = inst.config_json;
        if (typeof cfg === 'string') {
          try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
        }
        return cfg?.marketer_id === targetMarketerId;
      }).map((inst: any) => {
        let cfg = inst.config_json;
        if (typeof cfg === 'string') {
          try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
        }
        const instRate = cfg?.marketer_commission_rate !== undefined && cfg?.marketer_commission_rate !== null && cfg?.marketer_commission_rate !== ''
          ? Number(cfg.marketer_commission_rate)
          : defaultCommissionRate;
        const instDeduction = cfg?.marketer_base_deduction !== undefined && cfg?.marketer_base_deduction !== null && cfg?.marketer_base_deduction !== ''
          ? Number(cfg.marketer_base_deduction)
          : defaultBaseDeduction;

        instConfigMap.set(inst.id, { rate: instRate, deduction: instDeduction });

        return {
          id: inst.id,
          name: inst.name,
          phone: inst.phone,
          institute_code: inst.institute_code || cfg?.institute_code || '',
          created_at: inst.created_at,
          status: inst.status,
          is_active: inst.is_active,
          subscription_end: inst.subscription_end,
          custom_subscription_fee: inst.custom_subscription_fee,
          config_json: {
            institute_code: cfg?.institute_code || inst.institute_code || '',
            package_name: cfg?.package_name || cfg?.subscription?.package_name || '',
            package_rate: cfg?.package_rate ?? cfg?.subscription?.package_rate ?? 0,
            subscription_type: cfg?.subscription_type || cfg?.subscription?.subscription_type || 'monthly',
            paid_months: cfg?.paid_months || cfg?.subscription?.paid_months || [],
            due_amount: cfg?.due_amount || 0,
            marketer_id: cfg?.marketer_id,
            marketer_name: cfg?.marketer_name,
            marketer_commission_rate: instRate,
            marketer_base_deduction: instDeduction
          }
        };
      });

      const instIds = assignedInsts.map((i: any) => i.id);
      let subTransactions: any[] = [];

      if (instIds.length > 0) {
        const { data: txData, error: txErr } = await supabase
          .from('transactions')
          .select('id, institution_id, amount, transaction_id, sender_phone, description, status, created_at, approved_at, module, metadata')
          .in('institution_id', instIds)
          .eq('status', 'approved')
          .order('created_at', { ascending: false })
          .limit(2000);

        if (!txErr && txData) {
          const instNameMap = new Map<string, { name: string; code: string }>();
          assignedInsts.forEach((i: any) => {
            instNameMap.set(i.id, { name: i.name, code: i.institute_code || '' });
          });

          subTransactions = txData
            .filter((t: any) => {
              const desc = (t.description || '').toLowerCase();
              return (
                t.module === 'subscription' ||
                desc.includes('subscription') ||
                desc.includes('package') ||
                desc.includes('renew') ||
                desc.includes('প্যাকেজ') ||
                desc.includes('সাবস্ক্রিপশন')
              );
            })
            .map((t: any) => {
              const grossAmount = Number(t.amount) || 0;
              const instRule = instConfigMap.get(t.institution_id) || { rate: defaultCommissionRate, deduction: defaultBaseDeduction };
              const baseDeduction = instRule.deduction;
              const commissionRate = instRule.rate;
              const commissionableAmount = grossAmount > baseDeduction ? Number((grossAmount - baseDeduction).toFixed(2)) : 0;
              const marketerCommission = grossAmount > baseDeduction
                ? Number(((commissionableAmount * commissionRate) / 100).toFixed(2))
                : 0;
              const companyShare = Number((grossAmount - marketerCommission).toFixed(2));

              return {
                ...t,
                institution_name: instNameMap.get(t.institution_id)?.name || 'Unknown Institution',
                institute_code: instNameMap.get(t.institution_id)?.code || '',
                gross_amount: grossAmount,
                base_deduction: baseDeduction,
                commissionable_amount: commissionableAmount,
                commission_rate: commissionRate,
                marketer_commission: marketerCommission,
                company_share: companyShare
              };
            });
        }
      }

      return res.status(200).json({
        success: true,
        commission_config: {
          commission_rate: defaultCommissionRate,
          base_deduction: defaultBaseDeduction
        },
        institutions: assignedInsts,
        transactions: subTransactions
      });
    }

    if (!isSuperAdmin && !isManager) {
      return res.status(403).json({ error: 'Forbidden: Requires Super Admin or Manager role' });
    }

    const ensureManagerWriteAccess = async (requiredPermKeys: string[]): Promise<boolean> => {
      if (isSuperAdmin) return true;
      if (!isManager) return false;
      const profilePerms = (userProfile?.permissions && typeof userProfile.permissions === 'object')
        ? userProfile.permissions
        : {};
      let globalManagerPerms: Record<string, any> = {};
      try {
        const { data: sysRow } = await supabase
          .from('system_settings')
          .select('manager_permissions')
          .eq('id', '00000000-0000-0000-0000-000000000001')
          .maybeSingle();
        if (sysRow?.manager_permissions && typeof sysRow.manager_permissions === 'object') {
          globalManagerPerms = sysRow.manager_permissions;
        }
      } catch {
        // Non-fatal fallback to profile permissions
      }
      if (profilePerms.read_only === true || globalManagerPerms.read_only === true) {
        return false;
      }
      return requiredPermKeys.some((k) => Boolean(globalManagerPerms[k] || profilePerms[k]));
    };

    // Invalidate cache if action is a mutation/write action
    if (
      action &&
      typeof action === 'string' &&
      !action.startsWith('get_') &&
      !action.startsWith('audit_') &&
      !action.startsWith('check_') &&
      action !== 'admin_export_institution_students' &&
      !(action === 'admin_cleanup_duplicate_students' && body?.mode === 'preview')
    ) {
      serverAdminCache.invalidate();
    }

    if (action === 'audit_voice_refunds') {
      const allowed = await ensureManagerWriteAccess(['payment', 'subscription']);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: Only authorized admins can audit voice refunds' });
      }
      await autoFixVoiceRefunds(supabase);
      return res.status(200).json({ success: true });
    }

    if (action === 'get_global_stats') {
      const now = Date.now();
      const forceRefresh = !!body.force;
      if (!forceRefresh && serverAdminCache.globalStats.data && (now - serverAdminCache.globalStats.timestamp < SERVER_CACHE_TTL)) {
        return res.status(200).json(serverAdminCache.globalStats.data);
      }

      try {
        const { data: fastStats, error: fastErr } = await supabase.rpc('get_admin_dashboard_stats_fast');
        const statsCandidate = Array.isArray(fastStats) ? fastStats[0] : fastStats;
        if (
          !fastErr &&
          statsCandidate &&
          typeof statsCandidate === 'object' &&
          !Array.isArray(statsCandidate) &&
          ('totalInstitutions' in statsCandidate || 'totalStudents' in statsCandidate)
        ) {
          serverAdminCache.globalStats.data = statsCandidate;
          serverAdminCache.globalStats.timestamp = now;
          return res.status(200).json(statsCandidate);
        }
      } catch (rpcErr) {
        console.warn('get_admin_dashboard_stats_fast RPC failed, falling back:', rpcErr);
      }

      const [studentsRes, classesRes, teachersRes, approvedTransactions, instsData, stockRes, pendingRes] = await Promise.all([
        supabase.from('students').select('*', { count: 'exact', head: true }).not('class_id', 'is', null),
        supabase.from('classes').select('*', { count: 'exact', head: true }),
        supabase.from('teachers').select('*', { count: 'exact', head: true }),
        fetchAllRows((from, to) =>
          supabase
            .from('transactions')
            .select('id, sms_count, amount, type, module, description, transaction_id, created_at')
            .eq('status', 'approved')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to)
        ),
        fetchAllRows((from, to) =>
          supabase
            .from('institutions')
            .select('id, sms_balance, balance, is_active, institution_type, config_json')
            .eq('is_super_admin', false)
            .neq('name', 'SYSTEM_GLOBAL_INTERNAL')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to)
        ),
        supabase.from('admin_sms_stock').select('remaining_sms').maybeSingle(),
        supabase.from('transactions').select('*', { count: 'exact', head: true }).eq('status', 'pending').not('transaction_id', 'like', 'PENDING_%')
      ]);

      const creditTransactions = approvedTransactions.filter(t => !isDebitOrRefundTx(t));
      const totalAllocated = creditTransactions.reduce((sum, t) => sum + (Number(t.sms_count) || 0), 0);

      const subTransactions = creditTransactions.filter(isSubscriptionTx);
      const subRev = subTransactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

      const totalInWallets = instsData.reduce((sum, m) => sum + (Number(m.sms_balance) || 0), 0);
      const sentCount = Math.max(0, totalAllocated - totalInWallets);

      const voiceTransactions = creditTransactions.filter(isVoiceTx);
      const totalVoiceRecharged = voiceTransactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      const totalVoiceBalance = instsData.reduce((sum, m) => sum + (Number(m.balance) || 0), 0);
      const spentVoiceTk = Math.max(0, totalVoiceRecharged - totalVoiceBalance);

      const smsRev = Math.round(sentCount * 0.10);
      const voiceRev = Math.round((spentVoiceTk / 0.45) * 0.15);

      const monthlySubscriptionRevenue = subTransactions.reduce((acc: Record<string, number>, t) => {
        const monthKey = getDhakaMonthKey(t.created_at);
        if (monthKey) {
          acc[monthKey] = (acc[monthKey] || 0) + (Number(t.amount) || 0);
        }
        return acc;
      }, {});

      const totalRevenue = smsRev + voiceRev + subRev;
      const activeInsts = instsData.filter(m => m.is_active).length;
      const adminStock = stockRes.data?.remaining_sms || 0;

      const typeBreakdown = instsData.reduce((acc: any, m) => {
        const type = m.institution_type || 'madrasah';
        acc[type] = (acc[type] || 0) + 1;
        return acc;
      }, { madrasah: 0, school: 0, kindergarten: 0, choching: 0, system: 0 });

      const globalStatsResult = {
        totalStudents: studentsRes.count || 0,
        totalClasses: classesRes.count || 0,
        totalTeachers: teachersRes.count || 0,
        totalDistributedSMS: totalAllocated,
        totalSentSMS: sentCount,
        currentInUserWallets: totalInWallets,
        smsRevenue: smsRev,
        voiceRevenue: voiceRev,
        subscriptionRevenue: subRev,
        monthlySubscriptionRevenue,
        totalRevenue,
        pendingApprovals: pendingRes?.count || 0,
        totalInstitutions: instsData.length,
        activeInstitutions: activeInsts,
        totalVoiceBalance,
        adminSMSStock: adminStock,
        typeBreakdown
      };

      serverAdminCache.globalStats.data = globalStatsResult;
      serverAdminCache.globalStats.timestamp = now;

      return res.status(200).json(globalStatsResult);
    }

    if (action === 'audit_voice_balances') {
      const { data: broadcasts, error: fetchErr } = await supabase
        .from('voice_broadcasts')
        .select('*');

      if (fetchErr) throw fetchErr;

      const itemsToFix = (broadcasts || []).filter(b => Number(b.refunded_amount || 0) > Number(b.estimated_cost || 0));

      let totalExcessDeducted = 0;
      const results = [];

      for (const item of itemsToFix) {
        const estCost = Number(item.estimated_cost || 0);
        const refAmount = Number(item.refunded_amount || 0);
        const excessAmount = Number((refAmount - estCost).toFixed(2));

        if (excessAmount > 0) {
          const { data: inst } = await supabase
            .from('institutions')
            .select('balance, name')
            .eq('id', item.institution_id)
            .single();

          if (inst) {
            const currentBal = Number(inst.balance || 0);
            const newBal = Math.max(0, Number((currentBal - excessAmount).toFixed(2)));

            await supabase
              .from('institutions')
              .update({ balance: newBal })
              .eq('id', item.institution_id);

            await supabase.from('transactions').insert({
              institution_id: item.institution_id,
              amount: excessAmount,
              transaction_id: `CORRECT_VOICE_${item.id.slice(0, 8)}_${Date.now()}`,
              sender_phone: 'SYSTEM',
              description: `Voice refund audit correction: Deducted ${excessAmount} ৳ excess refund`,
              type: 'debit',
              status: 'approved',
              module: 'voice'
            });

            await supabase
              .from('voice_broadcasts')
              .update({ refunded_amount: estCost, is_refunded: true })
              .eq('id', item.id);

            totalExcessDeducted += excessAmount;
            results.push({
              institution_name: inst.name,
              broadcast_id: item.id,
              excess_refund: excessAmount,
              previous_balance: currentBal,
              new_balance: newBal
            });
          }
        }
      }

      return res.status(200).json({
        success: true,
        fixed_count: results.length,
        total_excess_deducted: Number(totalExcessDeducted.toFixed(2)),
        details: results
      });
    }

    if (action === 'get_detailed_report') {
      const { startISO, endISO, monthStr } = parseDhakaDateRange(body);

      const [rangeTransactions, smsLogsRes, voiceBroadcasts, allApprovedForSub] = await Promise.all([
        fetchAllRows((from, to) =>
          supabase
            .from('transactions')
            .select('id, amount, type, description, module, metadata, created_at, transaction_id, status, institution_id, institutions(name)')
            .eq('status', 'approved')
            .gte('created_at', startISO)
            .lte('created_at', endISO)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to)
        ),
        supabase
          .from('sms_logs')
          .select('*', { count: 'exact', head: true })
          .gte('created_at', startISO)
          .lte('created_at', endISO),
        fetchAllRows((from, to) =>
          supabase
            .from('voice_broadcasts')
            .select('id, total_numbers')
            .gte('created_at', startISO)
            .lte('created_at', endISO)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to)
        ),
        monthStr
          ? fetchAllRows((from, to) =>
              supabase
                .from('transactions')
                .select('id, amount, type, metadata, created_at, module, description, transaction_id')
                .eq('status', 'approved')
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .range(from, to)
            )
          : Promise.resolve([])
      ]);

      if (smsLogsRes.error) {
        console.error('sms_logs count error in get_detailed_report:', smsLogsRes.error);
      }

      const validTransactions = rangeTransactions.filter(t => !isDebitOrRefundTx(t));

      let subRechargeTotal = 0;
      if (monthStr) {
        const subTxList = allApprovedForSub.filter(isSubscriptionTx);
        subTxList.forEach(t => {
          const months = t.metadata?.months;
          if (Array.isArray(months) && months.length > 0) {
            if (months.includes(monthStr)) {
              subRechargeTotal += (Number(t.amount) || 0) / months.length;
            }
          } else {
            const tMonthStr = getDhakaMonthKey(t.created_at);
            if (tMonthStr === monthStr) {
              subRechargeTotal += Number(t.amount) || 0;
            }
          }
        });
      } else {
        subRechargeTotal = validTransactions
          .filter(isSubscriptionTx)
          .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      }

      const smsTransactions = validTransactions.filter(isSmsTx);
      const smsRechargeTotal = smsTransactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

      const voiceTransactions = validTransactions.filter(isVoiceTx);
      const voiceRechargeTotal = voiceTransactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

      const smsSentNum = smsLogsRes.count || 0;
      const voiceCallsNum = voiceBroadcasts.reduce((sum, t) => sum + (Number(t.total_numbers) || 0), 0);

      return res.status(200).json({
        smsRechargeTotal: Math.round(smsRechargeTotal * 100) / 100,
        voiceRechargeTotal: Math.round(voiceRechargeTotal * 100) / 100,
        subRechargeTotal: Math.round(subRechargeTotal * 100) / 100,
        smsSentNum,
        voiceCallsNum,
        transactions: validTransactions
      });
    }

    if (action === 'get_all_institutions') {
      const now = Date.now();
      const forceRefresh = !!body.force;
      if (!forceRefresh && serverAdminCache.institutions.data && (now - serverAdminCache.institutions.timestamp < SERVER_CACHE_TTL)) {
        return res.status(200).json({ institutions: serverAdminCache.institutions.data });
      }

      let rawRows: any[] | null = null;
      try {
        const { data: fastData, error: fastErr } = await supabase.rpc('get_admin_institutions_fast');
        if (!fastErr && Array.isArray(fastData)) {
          rawRows = fastData;
        }
      } catch (rpcErr) {
        console.warn('get_admin_institutions_fast RPC failed, falling back:', rpcErr);
      }

      if (!rawRows) {
        const { data, error } = await supabase.from('institutions')
          .select('*, student_count:students(count), class_count:classes(count), teacher_count:teachers(count)')
          .eq('is_super_admin', false)
          .neq('name', 'SYSTEM_GLOBAL_INTERNAL')
          .order('created_at', { ascending: false });

        if (error) throw error;
        rawRows = data || [];
      }

      const directCounts: Record<string, { students: number; classes: number; teachers: number; sms_balance: number; balance: number }> = {};
      const parentMap: Record<string, string> = {};

      rawRows.forEach(inst => {
        const sCount = typeof inst.student_count === 'number' ? inst.student_count : (inst.student_count?.[0]?.count || 0);
        const cCount = typeof inst.class_count === 'number' ? inst.class_count : (inst.class_count?.[0]?.count || 0);
        const tCount = typeof inst.teacher_count === 'number' ? inst.teacher_count : (inst.teacher_count?.[0]?.count || 0);
        const smsBal = Number(inst.sms_balance || 0);
        const voiceBal = Number(inst.balance || 0);

        directCounts[inst.id] = { students: sCount, classes: cCount, teachers: tCount, sms_balance: smsBal, balance: voiceBal };

        const config = parseConfigJson(inst.config_json);
        if (config?.parent_institution_id) {
          parentMap[inst.id] = config.parent_institution_id;
        }
      });

      // Aggregate child counts and balances into parent main institution
      const aggregateCounts: Record<string, { students: number; classes: number; teachers: number; sms_balance: number; balance: number }> = {};
      Object.keys(directCounts).forEach(id => {
        aggregateCounts[id] = { ...directCounts[id] };
      });

      Object.entries(parentMap).forEach(([childId, parentId]) => {
        if (aggregateCounts[parentId] && directCounts[childId]) {
          aggregateCounts[parentId].students += directCounts[childId].students;
          aggregateCounts[parentId].classes += directCounts[childId].classes;
          aggregateCounts[parentId].teachers += directCounts[childId].teachers;
          aggregateCounts[parentId].sms_balance += directCounts[childId].sms_balance;
          aggregateCounts[parentId].balance = Number((aggregateCounts[parentId].balance + directCounts[childId].balance).toFixed(2));
        }
      });

      // Flatten counts, balances, and slim config_json for Super Admin panel frontend
      const flattened = rawRows.map(inst => {
        const isBranch = !!parentMap[inst.id];
        const counts = isBranch ? (directCounts[inst.id] || { students: 0, classes: 0, teachers: 0, sms_balance: 0, balance: 0 }) : (aggregateCounts[inst.id] || { students: 0, classes: 0, teachers: 0, sms_balance: 0, balance: 0 });

        return {
          ...inst,
          config_json: slimInstitutionConfig(inst.config_json, inst.institute_code),
          sms_balance: counts.sms_balance,
          balance: counts.balance,
          student_count: counts.students,
          class_count: counts.classes,
          teacher_count: counts.teachers,
          direct_student_count: directCounts[inst.id]?.students || 0,
          direct_teacher_count: directCounts[inst.id]?.teachers || 0,
          direct_sms_balance: directCounts[inst.id]?.sms_balance || 0,
          direct_voice_balance: directCounts[inst.id]?.balance || 0
        };
      });

      serverAdminCache.institutions.data = flattened;
      serverAdminCache.institutions.timestamp = now;

      return res.status(200).json({ institutions: flattened });
    }

    if (action === 'get_inactive_institutions') {
      const now = Date.now();
      const forceRefresh = Boolean(body?.force_refresh);
      if (
        !forceRefresh &&
        serverAdminCache.inactiveInstitutions.data &&
        now - serverAdminCache.inactiveInstitutions.timestamp < SERVER_CACHE_TTL
      ) {
        return res.status(200).json(serverAdminCache.inactiveInstitutions.data);
      }

      const { data, error } = await supabase.rpc('get_inactive_institutions_report');
      if (error) {
        console.error('get_inactive_institutions_report RPC error:', error);
        return res.status(500).json({
          success: false,
          error: error.message || 'ইনঅ্যাক্টিভ প্রতিষ্ঠানের রিপোর্ট লোড করতে ব্যর্থ হয়েছে।'
        });
      }

      const rows = (Array.isArray(data) ? data : []).map((row: any) => {
        const isActive = row.is_active === true;
        const lastActivityAt = row.last_activity_at || null;
        const lastActivityType = row.last_activity_type || (lastActivityAt ? 'unknown' : 'never');
        const neverUsed =
          row.never_used === true ||
          lastActivityType === 'never' ||
          !lastActivityAt;

        let inactiveDays = Number(row.inactive_days);
        if (!Number.isFinite(inactiveDays) || inactiveDays < 0) {
          const refDateStr = lastActivityAt || row.created_at;
          if (refDateStr) {
            const diffMs = now - new Date(refDateStr).getTime();
            inactiveDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
          } else {
            inactiveDays = 0;
          }
        } else {
          inactiveDays = Math.floor(inactiveDays);
        }

        let createdDaysAgo = Number(row.created_days_ago);
        if (!Number.isFinite(createdDaysAgo) || createdDaysAgo < 0) {
          if (row.created_at) {
            const diffMs = now - new Date(row.created_at).getTime();
            createdDaysAgo = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
          } else {
            createdDaysAgo = inactiveDays;
          }
        } else {
          createdDaysAgo = Math.floor(createdDaysAgo);
        }

        return {
          ...row,
          is_active: isActive,
          last_activity_at: lastActivityAt,
          last_activity_type: neverUsed ? 'never' : lastActivityType,
          inactive_days: inactiveDays,
          created_days_ago: createdDaysAgo,
          never_used: neverUsed,
        };
      });

      const activeRows = rows.filter((r: any) => r.is_active === true);
      const summary = {
        active_total: activeRows.length,
        inactive_7d: activeRows.filter((r: any) => r.inactive_days >= 7).length,
        inactive_15d: activeRows.filter((r: any) => r.inactive_days >= 15).length,
        inactive_30d: activeRows.filter((r: any) => r.inactive_days >= 30).length,
        inactive_60d: activeRows.filter((r: any) => r.inactive_days >= 60).length,
        inactive_90d: activeRows.filter((r: any) => r.inactive_days >= 90).length,
        never_used_count: activeRows.filter((r: any) => r.never_used === true).length,
      };

      const payload = {
        success: true,
        summary,
        institutions: rows,
      };

      serverAdminCache.inactiveInstitutions.data = payload;
      serverAdminCache.inactiveInstitutions.timestamp = now;

      return res.status(200).json(payload);
    }

    if (action === 'get_institution_details') {
      const { id } = body;
      if (!id || typeof id !== 'string' || !UUID_REGEX.test(id)) {
        return res.status(400).json({ error: 'Valid institution ID is required' });
      }

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (instErr) throw instErr;
      if (!inst) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const instCfg = parseConfigJson(inst.config_json);
      const isChildBranch = Boolean(instCfg?.parent_institution_id);

      let branchRows: any[] = [];
      if (!isChildBranch) {
        const { data: children } = await supabase
          .from('institutions')
          .select('id, sms_balance, balance')
          .filter('config_json->>parent_institution_id', 'eq', id);
        branchRows = children || [];
      }

      const allTargetIds = [id, ...branchRows.map((b: any) => b.id)];

      const [
        aggStudentsRes,
        aggClassesRes,
        aggTeachersRes,
        directStudentsRes,
        directTeachersRes
      ] = await Promise.all([
        supabase
          .from('students')
          .select('*', { count: 'exact', head: true })
          .in('institution_id', allTargetIds)
          .not('class_id', 'is', null),
        supabase
          .from('classes')
          .select('*', { count: 'exact', head: true })
          .in('institution_id', allTargetIds),
        supabase
          .from('teachers')
          .select('*', { count: 'exact', head: true })
          .in('institution_id', allTargetIds),
        supabase
          .from('students')
          .select('*', { count: 'exact', head: true })
          .eq('institution_id', id)
          .not('class_id', 'is', null),
        supabase
          .from('teachers')
          .select('*', { count: 'exact', head: true })
          .eq('institution_id', id)
      ]);

      const directSmsBal = Number(inst.sms_balance || 0);
      const directVoiceBal = Number(inst.balance || 0);
      const branchSmsBal = branchRows.reduce((sum, b) => sum + Number(b.sms_balance || 0), 0);
      const branchVoiceBal = branchRows.reduce((sum, b) => sum + Number(b.balance || 0), 0);

      const enrichedInstitution = {
        ...inst,
        sms_balance: isChildBranch ? directSmsBal : directSmsBal + branchSmsBal,
        balance: isChildBranch
          ? directVoiceBal
          : Number((directVoiceBal + branchVoiceBal).toFixed(2)),
        student_count: aggStudentsRes.count || 0,
        class_count: aggClassesRes.count || 0,
        teacher_count: aggTeachersRes.count || 0,
        direct_student_count: directStudentsRes.count || 0,
        direct_teacher_count: directTeachersRes.count || 0,
        direct_sms_balance: directSmsBal,
        direct_voice_balance: directVoiceBal
      };

      return res.status(200).json({
        success: true,
        institution: enrichedInstitution
      });
    }

    if (action === 'get_recent_institutions') {
      const limit = Number(body.limit) || 5;
      const { data, error } = await supabase.from('institutions')
        .select('*, student_count:students(count), teacher_count:teachers(count)')
        .eq('is_super_admin', false)
        .neq('name', 'SYSTEM_GLOBAL_INTERNAL')
        .order('created_at', { ascending: false })
        .limit(limit * 3);
      
      if (error) throw error;
      
      const directCounts: Record<string, { students: number; teachers: number; sms_balance: number; balance: number }> = {};
      const parentMap: Record<string, string> = {};

      (data || []).forEach(inst => {
        directCounts[inst.id] = {
          students: inst.student_count?.[0]?.count || 0,
          teachers: inst.teacher_count?.[0]?.count || 0,
          sms_balance: Number(inst.sms_balance || 0),
          balance: Number(inst.balance || 0)
        };
        const config = typeof inst.config_json === 'string' ? (() => { try { return JSON.parse(inst.config_json); } catch(e) { return {}; } })() : (inst.config_json || {});
        if (config?.parent_institution_id) {
          parentMap[inst.id] = config.parent_institution_id;
        }
      });

      const aggregateCounts: Record<string, { students: number; teachers: number; sms_balance: number; balance: number }> = {};
      Object.keys(directCounts).forEach(id => {
        aggregateCounts[id] = { ...directCounts[id] };
      });

      Object.entries(parentMap).forEach(([childId, parentId]) => {
        if (aggregateCounts[parentId] && directCounts[childId]) {
          aggregateCounts[parentId].students += directCounts[childId].students;
          aggregateCounts[parentId].teachers += directCounts[childId].teachers;
          aggregateCounts[parentId].sms_balance += directCounts[childId].sms_balance;
          aggregateCounts[parentId].balance = Number((aggregateCounts[parentId].balance + directCounts[childId].balance).toFixed(2));
        }
      });

      const flattened = (data || []).slice(0, limit).map(inst => {
        const isBranch = !!parentMap[inst.id];
        const counts = isBranch ? (directCounts[inst.id] || { students: 0, teachers: 0, sms_balance: 0, balance: 0 }) : (aggregateCounts[inst.id] || { students: 0, teachers: 0, sms_balance: 0, balance: 0 });

        return {
          ...inst,
          sms_balance: counts.sms_balance,
          balance: counts.balance,
          student_count: counts.students,
          teacher_count: counts.teachers
        };
      });
      
      return res.status(200).json({ institutions: flattened });
    }

    const txSelectProjection =
      'id, institution_id, amount, sms_count, type, module, status, description, transaction_id, sender_phone, metadata, created_at, institutions(id, name, phone, sms_rate, balance, sms_balance, reve_client_id, custom_subscription_fee, reve_api_key, institute_code)';

    const attachInstituteCodes = async (rows: any[]) => {
      if (!rows || rows.length === 0) return [];
      const codeMap = new Map<string, string>();
      if (Array.isArray(serverAdminCache.institutions.data)) {
        for (const cachedInst of serverAdminCache.institutions.data) {
          const code = cachedInst?.config_json?.institute_code || cachedInst?.institute_code;
          if (cachedInst?.id && code) codeMap.set(cachedInst.id, String(code));
        }
      }
      const missingIds = Array.from(
        new Set(
          rows
            .map((r: any) => r?.institution_id)
            .filter((id: any) => id && !codeMap.has(id) && !rows.find((row: any) => row.institution_id === id)?.institutions?.institute_code)
        )
      );
      if (missingIds.length > 0) {
        try {
          const { data: codeRows, error: codeErr } = await supabase
            .from('institutions')
            .select('id, institute_code, cfg_code:config_json->>institute_code')
            .in('id', missingIds);
          if (!codeErr && Array.isArray(codeRows)) {
            for (const cr of codeRows) {
              const code = cr.cfg_code || cr.institute_code;
              if (cr.id && code) codeMap.set(cr.id, String(code));
            }
          }
        } catch {
          // Non-fatal fallback; frontend also resolves from madrasahs list if needed
        }
      }
      return rows.map((tr: any) => {
        const derivedMethod = tr?.metadata?.payment_method || null;
        if (!tr?.institutions) {
          return { ...tr, payment_method: derivedMethod };
        }
        const resolvedCode =
          tr.institutions.config_json?.institute_code ||
          tr.institutions.institute_code ||
          codeMap.get(tr.institution_id) ||
          '';
        return {
          ...tr,
          payment_method: derivedMethod,
          institutions: {
            ...tr.institutions,
            ...(resolvedCode ? { config_json: { institute_code: resolvedCode } } : {})
          }
        };
      });
    };

    if (action === 'get_pending_transactions') {
      const { data, error } = await supabase.from('transactions')
        .select(txSelectProjection)
        .eq('status', 'pending')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const enriched = await attachInstituteCodes(data || []);
      return res.status(200).json({ transactions: enriched });
    }

    if (action === 'get_transaction_history') {
      const { modules, days = 30 } = body;
      const limit = Math.min(Math.max(Number(body.limit) || 300, 1), 1000);
      const offset = Math.max(Number(body.offset) || 0, 0);

      const startDate = new Date();
      startDate.setDate(startDate.getDate() - Number(days));
      startDate.setHours(0, 0, 0, 0);

      let query = supabase.from('transactions')
        .select(txSelectProjection)
        .neq('status', 'pending')
        .gte('created_at', startDate.toISOString())
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (modules && Array.isArray(modules) && modules.length > 0) {
        query = query.in('module', modules);
      }

      const { data, error } = await query;
      if (error) throw error;
      const rows = data || [];
      const enriched = await attachInstituteCodes(rows);
      return res.status(200).json({
        transactions: enriched,
        hasMore: rows.length === limit
      });
    }

    if (action === 'sync_all_to_sheet') {
      const { data: allInsts, error: fetchErr } = await supabase.from('institutions').select('*').eq('is_super_admin', false);
      if (fetchErr) throw fetchErr;

      const sheetUrl = process.env.GOOGLE_SHEETS_WEBAPP_URL;
      if (!sheetUrl) return res.status(400).json({ error: 'Sheet URL not configured' });

      const formattedInsts = allInsts.map(inst => {
        const config = typeof inst.config_json === 'string' ? JSON.parse(inst.config_json) : (inst.config_json || {});
        return {
          id: inst.id || '',
          code: config?.institute_code || 'N/A',
          name: inst.name || '',
          address: inst.address || 'N/A',
          subscription_type: config?.package_name || 'Free',
          phone: inst.phone || '',
          email: inst.email || '',
          type: inst.institution_type || 'madrasah'
        };
      });

      await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk_add_institutions', institutions: formattedInsts })
      });

      return res.status(200).json({ success: true, count: formattedInsts.length });
    }

    if (action === 'activate_module_for_all') {
      const { module_name } = body;
      if (!module_name) return res.status(400).json({ error: 'Module name is required' });

      // Get all institutions
      const { data: allInsts, error: fetchErr } = await supabase.from('institutions').select('id, config_json');
      if (fetchErr) throw fetchErr;

      let count = 0;
      for (const inst of allInsts) {
        const config = typeof inst.config_json === 'string' ? JSON.parse(inst.config_json) : (inst.config_json || {});
        if (!config.modules) config.modules = {};
        
        // Only update if it's not already true to avoid unnecessary writes
        if (config.modules[module_name] !== true) {
          config.modules[module_name] = true;
          await supabase.from('institutions').update({ config_json: config }).eq('id', inst.id);
          count++;
        }
      }

      return res.status(200).json({ success: true, updated: count, total: allInsts.length });
    }

    if (action === 'create_institution') {
      const allowed = await ensureManagerWriteAccess(['institution_info', 'institutions']);
      if (!allowed) {
        return res.status(403).json({
          error: 'Forbidden: আপনার নতুন প্রতিষ্ঠান তৈরি করার অনুমতি নেই'
        });
      }

      const { name, phone, email, password } = body;

      if (!name || !phone || !email || !password) {
        return res.status(400).json({ error: 'নাম, ফোন, ইমেইল এবং পাসওয়ার্ড আবশ্যক' });
      }

      const trimmedName = String(name).trim();
      const trimmedPhone = String(phone).trim();
      const trimmedEmail = String(email).trim().toLowerCase();
      const trimmedPassword = String(password).trim();

      if (!trimmedName || !trimmedPhone || !trimmedEmail || !trimmedPassword) {
        return res.status(400).json({ error: 'নাম, ফোন, ইমেইল এবং পাসওয়ার্ড আবশ্যক' });
      }

      const normalizedPhone = normalizeBdPhone(trimmedPhone);
      console.log('Admin API: Creating institution:', { name: trimmedName, email: trimmedEmail, phone: trimmedPhone });

      // 1. Pre-check institutions table for duplicate email (case-insensitive) or normalized phone
      const existingInstitutions = await fetchAllRows((from, to) =>
        supabase
          .from('institutions')
          .select('id, name, email, phone, institute_code, config_json')
          .range(from, to)
      );

      const duplicateInst = existingInstitutions.find((inst: any) => {
        const instEmail = (inst.email || '').trim().toLowerCase();
        if (instEmail && instEmail === trimmedEmail) return true;
        if (normalizedPhone) {
          const instPhone = normalizeBdPhone(inst.phone);
          if (instPhone && instPhone === normalizedPhone) return true;
        }
        return false;
      });

      if (duplicateInst) {
        const existingCode = duplicateInst.institute_code || parseConfigJson(duplicateInst.config_json)?.institute_code || '';
        return res.status(409).json({
          error: `এই ইমেইল বা ফোন নম্বর দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে (${duplicateInst.name}${existingCode ? ' - ' + existingCode : ''})। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।`
        });
      }

      // 2. Always create a brand-new Auth user — NEVER reuse an existing user ID
      const { data: authData, error: authError } = await supabase.auth.admin.createUser({
        email: trimmedEmail,
        password: trimmedPassword,
        email_confirm: true,
        user_metadata: {
          name: trimmedName,
          madrasah_name: trimmedName
        }
      });

      if (authError) {
        console.error('Auth creation error:', authError);
        const errMsg = String(authError.message || '');
        const isDuplicateAuth =
          /already.*(registered|exists)|duplicate|email.*exists/i.test(errMsg) ||
          (authError as any).status === 422;
        if (isDuplicateAuth) {
          return res.status(409).json({
            error: 'এই ইমেইল দিয়ে ইতিমধ্যেই একটি অ্যাকাউন্ট নিবন্ধিত রয়েছে। অন্য ইমেইল ব্যবহার করুন।'
          });
        }
        return res.status(400).json({
          error: errMsg || 'নতুন ইউজার অ্যাকাউন্ট তৈরি করা যায়নি।'
        });
      }

      const userId = authData?.user?.id;
      if (!userId) {
        return res.status(500).json({ error: 'নতুন ইউজার আইডি তৈরি করা যায়নি।' });
      }

      return await setupInstitution(
        supabase,
        userId,
        { ...body, name: trimmedName, phone: trimmedPhone, email: trimmedEmail },
        res
      );
    }

    if (action === 'update_institution') {
      const allowed = await ensureManagerWriteAccess([
        'institution_info',
        'api_security',
        'permissions',
        'subscription',
        'institutions'
      ]);
      if (!allowed) {
        return res.status(403).json({
          error: 'Forbidden: আপনার প্রতিষ্ঠানের তথ্য পরিবর্তন করার অনুমতি নেই'
        });
      }

      const { id, action: _action, clear_user_pin, ...updateFields } = body;
      if (!id) return res.status(400).json({ error: 'Institution ID is required' });
      const explicitClearPin = Boolean(clear_user_pin);

      if (updateFields.reve_non_masking_id !== undefined && !updateFields.reve_caller_id) {
        updateFields.reve_caller_id = updateFields.reve_non_masking_id;
      }

      // Fetch existing record to merge config_json cleanly and detect branch vs main institution accurately
      const { data: existingInst, error: existingInstErr } = await supabase
        .from('institutions')
        .select('id, is_active, status, config_json, subscription_end')
        .eq('id', id)
        .maybeSingle();

      if (existingInstErr) throw existingInstErr;
      if (!existingInst) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const existingCfg = parseConfigJson(existingInst.config_json);

      // If updating config_json, merge safely on top of existingCfg on the server
      let effectiveCfg: Record<string, any> = { ...existingCfg };
      if (updateFields.config_json !== undefined) {
        const incomingCfg = parseConfigJson(updateFields.config_json);
        effectiveCfg = { ...existingCfg, ...incomingCfg };

        if (
          existingCfg.public_site &&
          typeof existingCfg.public_site === 'object' &&
          incomingCfg.public_site &&
          typeof incomingCfg.public_site === 'object'
        ) {
          effectiveCfg.public_site = {
            ...existingCfg.public_site,
            ...incomingCfg.public_site,
          };
        }

        if (incomingCfg.modules && typeof incomingCfg.modules === 'object') {
          const normalizedMods = normalizeModulesConfig(incomingCfg.modules);
          if (normalizedMods) {
            effectiveCfg.modules = normalizedMods;
          }
        }

        const incomingPin =
          typeof incomingCfg.user_pin === 'string' ? incomingCfg.user_pin.trim() : '';
        if (!incomingPin && existingCfg.user_pin && !explicitClearPin) {
          effectiveCfg.user_pin = existingCfg.user_pin;
        } else if (explicitClearPin) {
          delete effectiveCfg.user_pin;
        }

        updateFields.config_json = effectiveCfg;
      }

      // Sanitize and validate Super Admin custom public_site.slug uniqueness
      if (effectiveCfg?.public_site && typeof effectiveCfg.public_site === 'object') {
        const rawSlug = effectiveCfg.public_site.slug;
        if (rawSlug !== undefined && rawSlug !== null && String(rawSlug).trim() !== '') {
          const normalizedSlug = String(rawSlug)
            .trim()
            .toLowerCase()
            .replace(/[\s._/]+/g, '-')
            .replace(/[^a-z0-9-]/g, '')
            .replace(/-+/g, '-')
            .replace(/^-+|-+$/g, '');

          if (normalizedSlug) {
            const [bySlugRes, byTopCodeRes, byJsonCodeRes] = await Promise.all([
              supabase
                .from('institutions')
                .select('id, config_json')
                .filter('config_json->public_site->>slug', 'ilike', normalizedSlug)
                .neq('id', id)
                .limit(5),
              supabase
                .from('institutions')
                .select('id, institute_code, config_json')
                .ilike('institute_code', normalizedSlug)
                .neq('id', id)
                .limit(5),
              supabase
                .from('institutions')
                .select('id, config_json')
                .ilike('config_json->>institute_code', normalizedSlug)
                .neq('id', id)
                .limit(5),
            ]);

            const currentParentId = String(effectiveCfg?.parent_institution_id || '').trim();
            const currentFamilyRootId = currentParentId || String(id);
            const isSameBranchFamily = (row: any) => {
              const rowCfg = parseConfigJson(row?.config_json);
              const rowParentId = String(rowCfg?.parent_institution_id || '').trim();
              const rowFamilyRootId = rowParentId || String(row?.id || '');
              return rowFamilyRootId === currentFamilyRootId;
            };

            const slugConflict = (bySlugRes.data || []).some(
              (row: any) =>
                !isSameBranchFamily(row) &&
                String(parseConfigJson(row.config_json)?.public_site?.slug || '')
                  .trim()
                  .toLowerCase() === normalizedSlug
            );
            const topCodeConflict = (byTopCodeRes.data || []).some(
              (row: any) =>
                !isSameBranchFamily(row) &&
                String(row.institute_code || '').trim().toLowerCase() === normalizedSlug
            );
            const jsonCodeConflict = (byJsonCodeRes.data || []).some(
              (row: any) =>
                !isSameBranchFamily(row) &&
                String(parseConfigJson(row.config_json)?.institute_code || '')
                  .trim()
                  .toLowerCase() === normalizedSlug
            );

            if (slugConflict || topCodeConflict || jsonCodeConflict) {
              return res.status(409).json({
                error: 'এই নামটি ইতিমধ্যেই অন্য প্রতিষ্ঠানের জন্য ব্যবহৃত হয়েছে',
              });
            }

            effectiveCfg.public_site = {
              ...effectiveCfg.public_site,
              slug: normalizedSlug,
            };
          } else {
            const { slug: _removed, ...restPublicSite } = effectiveCfg.public_site;
            effectiveCfg.public_site = restPublicSite;
          }
          updateFields.config_json = effectiveCfg;
        } else if (rawSlug === '' || rawSlug === null) {
          const { slug: _removed, ...restPublicSite } = effectiveCfg.public_site;
          effectiveCfg.public_site = restPublicSite;
          updateFields.config_json = effectiveCfg;
        }
      }

      // Clear auto_deactivated flags whenever institution is active and not suspended
      const targetIsActive =
        updateFields.is_active !== undefined
          ? Boolean(updateFields.is_active)
          : Boolean(existingInst.is_active);
      const targetStatus =
        updateFields.status !== undefined ? updateFields.status : existingInst.status;
      if (targetIsActive === true && targetStatus !== 'suspended') {
        if (
          effectiveCfg.auto_deactivated_month !== undefined ||
          effectiveCfg.auto_deactivated_at !== undefined
        ) {
          delete effectiveCfg.auto_deactivated_month;
          delete effectiveCfg.auto_deactivated_at;
          updateFields.config_json = effectiveCfg;
        }
      }

      // Track intentional per-branch manual deactivation vs auto-deactivation
      if (effectiveCfg.parent_institution_id) {
        if (updateFields.is_active === false || updateFields.status === 'suspended') {
          effectiveCfg.branch_manually_disabled = true;
          updateFields.config_json = effectiveCfg;
        } else if (updateFields.is_active === true && updateFields.status !== 'suspended') {
          effectiveCfg.branch_manually_disabled = false;
          updateFields.config_json = effectiveCfg;
        }
      }

      const { data, error } = await supabase
        .from('institutions')
        .update(updateFields)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const updatedCfg = parseConfigJson(data?.config_json);
      // If updating a main/root institution, keep child branches' subscription & active status in sync
      if (!updatedCfg.parent_institution_id) {
        await syncChildBranchesWithParentSubscription(supabase, id, {
          configUpdates: updatedCfg,
          subscription_end:
            updateFields.subscription_end !== undefined ? data.subscription_end : undefined,
          is_active:
            updateFields.is_active !== undefined
              ? Boolean(data.is_active)
              : data.is_active
                ? true
                : undefined,
          status: data.status
        });
      }

      serverAdminCache.invalidate();
      return res.status(200).json({ success: true, data });
    }

    if (action === 'delete_institution') {
      const { id } = body;
      if (!id) return res.status(400).json({ error: 'Institution ID is required' });

      // Delete the institution (cascades should handle profiles/students etc in DB)
      const { error } = await supabase.from('institutions').delete().eq('id', id);
      if (error) throw error;
      
      // Also delete from auth if possible
      try {
        await supabase.auth.admin.deleteUser(id);
      } catch (e) {
        console.warn('Failed to delete auth user during institution deletion:', e);
      }

      return res.status(200).json({ success: true });
    }

    if (action === 'update_staff') {
      const { id, name, email, password, role, permissions, is_active } = body;
      if (!id) return res.status(400).json({ error: 'Staff ID is required' });

      const updates: any = {};
      if (name !== undefined) updates.full_name = name;
      if (role !== undefined) updates.role = role;
      if (permissions !== undefined) updates.permissions = permissions;
      if (is_active !== undefined) updates.is_active = is_active;

      const { error: profileError } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', id);

      if (profileError) throw profileError;

      // Update auth user if name/email/password changed
      const authUpdates: any = {};
      if (name) authUpdates.user_metadata = { name: name };
      if (email) authUpdates.email = email;
      if (password) authUpdates.password = password;

      if (Object.keys(authUpdates).length > 0) {
        const { error: authError } = await supabase.auth.admin.updateUserById(id, authUpdates);
        if (authError) throw authError;
      }

      return res.status(200).json({ success: true });
    }

    if (action === 'update_system_settings') {
      const { id, action: _ignoreAction, ...updates } = body;
      const targetId = id || '00000000-0000-0000-0000-000000000001';
      if (updates.reve_non_masking_id !== undefined && !updates.reve_caller_id) {
        updates.reve_caller_id = updates.reve_non_masking_id;
      }

      if (updates.sms_provider_config && typeof updates.sms_provider_config === 'object') {
        const { data: existingSettings } = await supabase
          .from('system_settings')
          .select('sms_provider_config')
          .eq('id', targetId)
          .maybeSingle();

        const existingCfg = (existingSettings?.sms_provider_config && typeof existingSettings.sms_provider_config === 'object')
          ? existingSettings.sms_provider_config
          : {};

        updates.sms_provider_config = {
          ...existingCfg,
          ...updates.sms_provider_config,
          ...(existingCfg.payment_gateway && !updates.sms_provider_config.payment_gateway
            ? { payment_gateway: existingCfg.payment_gateway }
            : {}),
          ...(existingCfg.eps_vault && !updates.sms_provider_config.eps_vault
            ? { eps_vault: existingCfg.eps_vault }
            : {}),
        };
      }

      const { data, error } = await supabase
        .from('system_settings')
        .upsert({ id: targetId, ...updates })
        .select()
        .single();
      
      if (error) throw error;

      return res.status(200).json({ success: true, data });
    }

    if (action === 'update_package') {
      const { id, name, rate, features, sort_order } = body;
      let result;
      if (id && id.length > 5) {
        result = await supabase
          .from('subscription_packages')
          .update({ name, rate, features, sort_order })
          .eq('id', id)
          .select()
          .single();
      } else {
        result = await supabase
          .from('subscription_packages')
          .insert([{ name, rate, features, sort_order }])
          .select()
          .single();
      }
      
      if (result.error) throw result.error;
      return res.status(200).json({ success: true, data: result.data });
    }

    if (action === 'delete_staff') {
      const { id } = body;
      const { error } = await supabase.from('profiles').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'quick_recharge') {
      const { id, type, amount } = body;
      
      // Fetch current balance and rates
      const { data: inst, error: fetchError } = await supabase
        .from('institutions')
        .select('balance, sms_balance, sms_rate, voice_rate, reve_client_id, sms_type')
        .eq('id', id)
        .single();
      
      if (fetchError) throw fetchError;

      let creditAmount = Number(amount);
      
      if (type === 'sms') {
        // Calculate SMS count based on rate
        const { data: settings } = await supabase.from('system_settings').select('sms_rate, sms_provider_config').eq('id', '00000000-0000-0000-0000-000000000001').single();
        const providerConfig = (settings?.sms_provider_config as any) || {};
        const defaultType = providerConfig.default_type || 'non_masking';
        
        const isMaskingAccount = !!inst.reve_client_id;
        const instSmsType = isMaskingAccount ? 'masking' : (inst.sms_type || defaultType);
        
        let smsRate = 0;
        if (instSmsType === 'masking' && providerConfig.masking_rate) {
          smsRate = Number(providerConfig.masking_rate);
        } else if (instSmsType === 'non_masking' && providerConfig.non_masking_rate) {
          smsRate = Number(providerConfig.non_masking_rate);
        }

        if (!smsRate || smsRate <= 0) {
          smsRate = Number(inst.sms_rate);
          if (!smsRate || smsRate <= 0) {
            smsRate = Number(settings?.sms_rate || 0.55);
          }
        }
        creditAmount = Math.ceil(Number(amount) / smsRate);
      }

      const currentBalance = type === 'voice' ? (inst.balance || 0) : (inst.sms_balance || 0);
      const newBalance = currentBalance + creditAmount;
      
      const updateData = type === 'voice' ? { balance: newBalance } : { sms_balance: newBalance };
      
      const { error: updateError } = await supabase
        .from('institutions')
        .update(updateData)
        .eq('id', id);
      
      if (updateError) throw updateError;

      // Log transaction with running balance metadata
      await supabase.from('transactions').insert({
        transaction_id: `ADMIN_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        institution_id: id,
        amount: Number(amount),
        sms_count: type === 'sms' ? creditAmount : null,
        sender_phone: 'Admin',
        description: `Admin Quick ${type.toUpperCase()} Credit`,
        module: type,
        status: 'approved',
        metadata: {
          payment_method: 'Admin Transfer',
          balance_before: currentBalance,
          balance_after: newBalance,
          credit_amount: creditAmount
        }
      });

      return res.status(200).json({ success: true, balance_before: currentBalance, balance_after: newBalance });
    }

    if (action === 'approve_transaction') {
      const { id, status, amount, institution_id, module, metadata, sms_count } = body;
      
      // Update transaction status
      const updatePayload: any = { status };
      if (amount !== undefined) updatePayload.amount = amount;
      if (sms_count !== undefined) updatePayload.sms_count = sms_count;
      
      // If module/inst_id is missing, fetch them
      let targetModule = module;
      let targetInstId = institution_id;
      let targetAmount = amount;
      let targetSmsCount = sms_count;

      if (!targetModule || !targetInstId || targetAmount === undefined) {
        const { data: tr } = await supabase.from('transactions').select('*').eq('id', id).single();
        if (tr) {
          targetModule = targetModule || tr.module;
          targetInstId = targetInstId || tr.institution_id;
          targetAmount = targetAmount === undefined ? tr.amount : targetAmount;
          targetSmsCount = targetSmsCount === undefined ? tr.sms_count : targetSmsCount;
        }
      }

      const { error: trError } = await supabase
        .from('transactions')
        .update(updatePayload)
        .eq('id', id);
      
      if (trError) throw trError;

      if (status === 'approved') {
        if (targetModule === 'voice' || targetModule === 'payment') {
          const { data: instData, error: instError } = await supabase.from('institutions').select('balance').eq('id', targetInstId).single();
          if (instError) throw instError;
          const currentBal = Number(instData.balance || 0);
          const newBalance = currentBal + Number(targetAmount);
          const { error: balanceError } = await supabase.from('institutions').update({ balance: newBalance }).eq('id', targetInstId);
          if (balanceError) throw balanceError;

          // Record balance_before & balance_after in transaction metadata
          await supabase.from('transactions').update({
            metadata: {
              ...(metadata || {}),
              balance_before: currentBal,
              balance_after: newBalance
            }
          }).eq('id', id);
        } else if (targetModule === 'sms') {
          const { data: instData, error: instError } = await supabase.from('institutions').select('sms_balance, sms_rate, sms_type, reve_client_id').eq('id', targetInstId).single();
          if (instError) throw instError;
          
          // Calculate SMS count if missing
          let creditAmount = Number(targetSmsCount);
          if (isNaN(creditAmount) || creditAmount <= 0) {
            const { data: settings } = await supabase.from('system_settings').select('sms_rate, sms_provider_config').eq('id', '00000000-0000-0000-0000-000000000001').single();
            const providerConfig = (settings?.sms_provider_config as any) || {};
            const defaultType = providerConfig.default_type || 'non_masking';
            
            const isMaskingAccount = !!instData.reve_client_id;
            const instSmsType = isMaskingAccount ? 'masking' : (instData.sms_type || defaultType);
            
            let smsRate = 0;
            if (instSmsType === 'masking' && providerConfig.masking_rate) {
              smsRate = Number(providerConfig.masking_rate);
            } else if (instSmsType === 'non_masking' && providerConfig.non_masking_rate) {
              smsRate = Number(providerConfig.non_masking_rate);
            }

            if (!smsRate || smsRate <= 0) {
              smsRate = Number(instData.sms_rate);
              if (!smsRate || smsRate <= 0) {
                smsRate = Number(settings?.sms_rate || 0.55);
              }
            }
            creditAmount = Math.ceil(Number(targetAmount || 0) / smsRate);
          }

          const currentSmsBal = Number(instData.sms_balance || 0);
          const newBalance = currentSmsBal + creditAmount;
          
          const { error: balanceError } = await supabase.from('institutions').update({ sms_balance: newBalance }).eq('id', targetInstId);
          if (balanceError) throw balanceError;

          // Record balance_before & balance_after in transaction metadata
          await supabase.from('transactions').update({
            metadata: {
              ...(metadata || {}),
              sms_balance_before: currentSmsBal,
              sms_balance_after: newBalance
            }
          }).eq('id', id);

          // Update Admin SMS Stock
          const { data: stockData, error: stockFetchError } = await supabase
            .from('admin_sms_stock')
            .select('*')
            .limit(1)
            .single();
          if (!stockFetchError && stockData) {
            await supabase
              .from('admin_sms_stock')
              .update({ 
                remaining_sms: (stockData.remaining_sms || 0) - creditAmount,
                last_updated: new Date().toISOString()
              })
              .eq('id', stockData.id);
          }
        } else if (targetModule === 'subscription') {
          const { data: instData, error: instFetchError } = await supabase
            .from('institutions')
            .select('config_json, subscription_end')
            .eq('id', targetInstId)
            .single();
          
          if (!instFetchError && instData) {
            const config = parseConfigJson(instData.config_json);
            const rootId = config.parent_institution_id || targetInstId;

            let rootConfig = config;
            let rootSubEnd = instData.subscription_end;
            if (rootId !== targetInstId) {
              const { data: rootData } = await supabase
                .from('institutions')
                .select('config_json, subscription_end')
                .eq('id', rootId)
                .maybeSingle();
              if (rootData) {
                rootConfig = parseConfigJson(rootData.config_json);
                rootSubEnd = rootData.subscription_end;
              }
            }

            const currentPaidMonths = Array.isArray(rootConfig.paid_months) ? rootConfig.paid_months : [];
            const newMonths = Array.isArray(metadata?.months) ? metadata.months : [];
            const updatedPaidMonths = Array.from(new Set([...currentPaidMonths, ...newMonths])).sort();
            
            const updatedConfig: Record<string, any> = {
              ...rootConfig,
              paid_months: updatedPaidMonths,
              package_name: metadata?.package_name || rootConfig.package_name,
              package_rate: metadata?.package_rate || rootConfig.package_rate,
              subscription_type: metadata?.subscription_type || rootConfig.subscription_type
            };
            delete updatedConfig.auto_deactivated_month;
            delete updatedConfig.auto_deactivated_at;

            const computedEnd = computeSubscriptionEndFromMonths(updatedPaidMonths);
            const newSubEnd = pickLaterSubscriptionEnd(rootSubEnd, computedEnd);

            const { error: instUpdateError } = await supabase
              .from('institutions')
              .update({ 
                config_json: updatedConfig,
                ...(newSubEnd ? { subscription_end: newSubEnd } : {}),
                status: 'active',
                is_active: true
              })
              .eq('id', rootId);
            if (instUpdateError) throw instUpdateError;

            await syncChildBranchesWithParentSubscription(supabase, rootId, {
              configUpdates: updatedConfig,
              subscription_end: newSubEnd,
              is_active: true,
              status: 'active'
            });
            serverAdminCache.invalidate();
          }
        }
      }

      return res.status(200).json({ success: true });
    }

    if (action === 'get_payment_history') {
      const { institution_id, module: filterModule } = body;
      if (!institution_id) return res.status(400).json({ error: 'Institution ID is required' });

      let query = supabase
        .from('transactions')
        .select('*')
        .eq('institution_id', institution_id)
        .order('created_at', { ascending: false });

      if (filterModule && filterModule !== 'all') {
        query = query.eq('module', filterModule);
      }
      
      const { data, error } = await query;
      
      if (error) {
        console.error('Error fetching payment history:', error);
        throw error;
      }
      return res.status(200).json({ history: data || [] });
    }

    if (action === 'get_historical_balance') {
      const { institution_id, target_date } = body;
      if (!institution_id) return res.status(400).json({ error: 'Institution ID is required' });

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, name, balance, sms_balance')
        .eq('id', institution_id)
        .single();

      if (instErr || !inst) return res.status(404).json({ error: 'Institution not found' });

      let targetIso = new Date().toISOString();
      if (target_date) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(target_date)) {
          // If pure YYYY-MM-DD date provided, default to end of that day (23:59:59.999)
          const [y, m, d] = target_date.split('-').map(Number);
          targetIso = new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
        } else {
          targetIso = new Date(target_date).toISOString();
        }
      }

      // Fetch all approved transactions that occurred strictly after targetIso
      const { data: laterTxs, error: txErr } = await supabase
        .from('transactions')
        .select('amount, type, status, module, sms_count, created_at, description, transaction_id')
        .eq('institution_id', institution_id)
        .eq('status', 'approved')
        .gt('created_at', targetIso);

      if (txErr) throw txErr;

      let voiceDelta = 0;
      let smsDelta = 0;

      for (const t of laterTxs || []) {
        const amt = Number(t.amount || 0);
        const smsC = Number(t.sms_count || 0);

        if (t.module === 'voice' || t.module === 'payment' || (!t.module && amt > 0)) {
          if (t.type === 'credit') voiceDelta += amt;
          else if (t.type === 'debit') voiceDelta -= amt;
        }

        if (t.module === 'sms') {
          if (t.type === 'credit') smsDelta += smsC;
          else if (t.type === 'debit') smsDelta -= smsC;
        }
      }

      const historicalVoice = Math.max(0, Math.round((Number(inst.balance || 0) - voiceDelta) * 100) / 100);
      const historicalSms = Math.max(0, Math.round((Number(inst.sms_balance || 0) - smsDelta)));

      return res.status(200).json({
        success: true,
        institution_id,
        institution_name: inst.name,
        target_date: targetIso,
        current_voice_balance: Number(inst.balance || 0),
        current_sms_balance: Number(inst.sms_balance || 0),
        historical_voice_balance: historicalVoice,
        historical_sms_balance: historicalSms,
        transactions_since_target: (laterTxs || []).length,
      });
    }

    if (action === 'delete_payment_history') {
      const { transaction_id } = body;
      const { error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', transaction_id);
        
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'approve_voice') {
      const targetId = body.id || body.voice_id;
      if (!targetId) return res.status(400).json({ error: 'Voice ID is required' });

      const { data: existingVoice } = await supabase
        .from('voice_templates')
        .select('id, provider_status')
        .eq('id', targetId)
        .maybeSingle();

      const nextProviderStatus =
        existingVoice?.provider_status === 'internet_only' ? 'internet_only' : 'approved';

      const { data, error } = await supabase
        .from('voice_templates')
        .update({
          admin_status: 'approved',
          provider_status: nextProviderStatus,
          status: 'approved'
        })
        .eq('id', targetId)
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ success: true, data });
    }

    if (action === 'reject_voice') {
      const targetId = body.id || body.voice_id;
      if (!targetId) return res.status(400).json({ error: 'Voice ID is required' });

      const { data: existingVoice } = await supabase
        .from('voice_templates')
        .select('id, provider_status')
        .eq('id', targetId)
        .maybeSingle();

      const nextProviderStatus =
        existingVoice?.provider_status === 'internet_only' ? 'internet_only' : 'rejected';

      const { data, error } = await supabase
        .from('voice_templates')
        .update({
          admin_status: 'rejected',
          provider_status: nextProviderStatus,
          status: 'rejected'
        })
        .eq('id', targetId)
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ success: true, data });
    }

    if (action === 'update_voice_title') {
      const targetId = body.id || body.voice_id;
      const title = body.title ? body.title.toString().trim() : '';
      if (!targetId || !title) return res.status(400).json({ error: 'Voice ID and title are required' });

      const { data, error } = await supabase
        .from('voice_templates')
        .update({
          title: title
        })
        .eq('id', targetId)
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ success: true, data });
    }

    if (action === 'get_pending_voices') {
      const [voicesRes, instsRes] = await Promise.all([
        supabase
          .from('voice_templates')
          .select('*')
          .or('admin_status.eq.pending,provider_status.eq.pending')
          .order('created_at', { ascending: false }),
        supabase
          .from('institutions')
          .select('id, name, phone')
      ]);

      if (voicesRes.error) throw voicesRes.error;
      const rawVoices = voicesRes.data || [];
      const instMap = new Map<string, any>();
      for (const inst of instsRes.data || []) {
        if (inst?.id) instMap.set(inst.id, { id: inst.id, name: inst.name, phone: inst.phone });
      }
      for (const v of rawVoices) {
        if (v.institution_id && !v.institutions) {
          v.institutions = instMap.get(v.institution_id) || null;
        }
      }

      // Check if any non-internet voice is missing a playable file_url
      const missingVoices = rawVoices.filter((v: any) => v.provider_status !== 'internet_only' && (!v.file_url || !v.file_url.startsWith('http')));
      if (missingVoices.length > 0 && process.env.AWAJ_API_TOKEN) {
        try {
          const nowVoices = Date.now();
          let voiceList: any[] | null =
            serverAwajVoicesCache.data && (nowVoices - serverAwajVoicesCache.timestamp < SERVER_AWAJ_VOICES_TTL)
              ? serverAwajVoicesCache.data
              : null;

          if (!voiceList) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3000);
            try {
              const awajRes = await fetch('https://api.awajdigital.com/api/voices', {
                headers: {
                  'Authorization': `Bearer ${process.env.AWAJ_API_TOKEN.trim()}`,
                  'Accept': 'application/json'
                },
                signal: controller.signal
              });
              if (awajRes.ok) {
                const awajData = await awajRes.json();
                voiceList = Array.isArray(awajData) ? awajData : (awajData.voices || awajData.data || []);
                serverAwajVoicesCache.data = voiceList;
                serverAwajVoicesCache.timestamp = Date.now();
              }
            } finally {
              clearTimeout(timer);
            }
          }

          if (voiceList && voiceList.length > 0) {
            for (const v of rawVoices) {
              if (v.provider_status !== 'internet_only' && (!v.file_url || !v.file_url.startsWith('http'))) {
                const match = voiceList.find((av: any) => 
                  (v.provider_voice_id && String(av.id) === String(v.provider_voice_id)) ||
                  (v.provider_voice_name && av.name && av.name.toLowerCase() === v.provider_voice_name.toLowerCase()) ||
                  (v.title && av.name && (av.name.toLowerCase().includes(v.title.toLowerCase()) || v.title.toLowerCase().includes(av.name.toLowerCase())))
                );
                if (match) {
                  let foundUrl = match.previewUrl || match.file_url || match.preview_url || match.url || '';
                  if (foundUrl && !foundUrl.startsWith('http') && !foundUrl.startsWith('data:')) {
                    const cleanPath = foundUrl.startsWith('/') ? foundUrl : `/${foundUrl}`;
                    foundUrl = `https://api.awajdigital.com${cleanPath}`;
                  }
                  if (foundUrl) {
                    v.file_url = foundUrl;
                    // Persist to database so it stays permanently available
                    supabase.from('voice_templates').update({ file_url: foundUrl }).eq('id', v.id).then();
                  }
                } else if (v.file_url && (v.file_url.startsWith('/') || v.file_url.startsWith('voices/') || v.file_url.startsWith('uploads/'))) {
                  const cleanPath = v.file_url.startsWith('/') ? v.file_url : `/${v.file_url}`;
                  v.file_url = `https://api.awajdigital.com${cleanPath}`;
                }
              }
            }
          }
        } catch (awajErr) {
          console.warn('Could not auto-enrich pending voices from Awaj:', awajErr);
        }
      }

      return res.status(200).json({
        success: true,
        voices: rawVoices,
        institutions: instsRes.data || []
      });
    }

    if (action === 'payment_update') {
      const allowed = await ensureManagerWriteAccess(['payment', 'subscription']);
      if (!allowed) {
        return res.status(403).json({
          error: 'Forbidden: আপনার পেমেন্ট বা সাবস্ক্রিপশন আপডেট করার অনুমতি নেই'
        });
      }

      const { id, amount, description, payment_method, metadata, updated_config } = body;
      if (!id || typeof id !== 'string') {
        return res.status(400).json({ error: 'Institution ID is required' });
      }
      const numericAmount = Number(amount);
      if (!Number.isFinite(numericAmount) || numericAmount < 0) {
        return res.status(400).json({ error: 'Invalid payment amount' });
      }

      // Always fetch fresh institution row on server FIRST so stale client config never overwrites DB state
      const { data: existingInst, error: existingInstErr } = await supabase
        .from('institutions')
        .select('id, config_json, subscription_end, is_active, status')
        .eq('id', id)
        .maybeSingle();

      if (existingInstErr) throw existingInstErr;
      if (!existingInst) {
        return res.status(404).json({ error: 'Institution not found' });
      }

      const existingCfg = parseConfigJson(existingInst.config_json);
      const parsedUpdatedConfig = parseConfigJson(updated_config);
      const incomingMeta = metadata && typeof metadata === 'object' ? metadata : {};

      const existingPaidMonths = Array.isArray(existingCfg.paid_months) ? existingCfg.paid_months : [];
      const incomingMetaMonths = Array.isArray(incomingMeta.months) ? incomingMeta.months : [];
      const incomingConfigMonths = Array.isArray(parsedUpdatedConfig.paid_months)
        ? parsedUpdatedConfig.paid_months
        : [];

      const mergedPaidMonths = Array.from(
        new Set(
          [...existingPaidMonths, ...incomingMetaMonths, ...incomingConfigMonths]
            .filter((m) => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim())
        )
      ).sort();

      const mergedConfig: Record<string, any> = {
        ...existingCfg,
        paid_months: mergedPaidMonths
      };

      if (parsedUpdatedConfig.package_name !== undefined) {
        mergedConfig.package_name = parsedUpdatedConfig.package_name;
      } else if (incomingMeta.package_name !== undefined) {
        mergedConfig.package_name = incomingMeta.package_name;
      }

      if (parsedUpdatedConfig.package_rate !== undefined) {
        mergedConfig.package_rate = parsedUpdatedConfig.package_rate;
      } else if (incomingMeta.package_rate !== undefined) {
        mergedConfig.package_rate = incomingMeta.package_rate;
      }

      if (parsedUpdatedConfig.subscription_type !== undefined) {
        mergedConfig.subscription_type = parsedUpdatedConfig.subscription_type;
      } else if (incomingMeta.subscription_type !== undefined) {
        mergedConfig.subscription_type = incomingMeta.subscription_type;
      }

      if (parsedUpdatedConfig.subscription_note !== undefined) {
        mergedConfig.subscription_note = parsedUpdatedConfig.subscription_note;
      }

      if (parsedUpdatedConfig.due_amount !== undefined) {
        mergedConfig.due_amount = parsedUpdatedConfig.due_amount;
      } else if (incomingMeta.due_amount !== undefined) {
        mergedConfig.due_amount = incomingMeta.due_amount;
      }

      if (parsedUpdatedConfig.modules && typeof parsedUpdatedConfig.modules === 'object') {
        const normalizedMods = normalizeModulesConfig(parsedUpdatedConfig.modules);
        if (normalizedMods) {
          mergedConfig.modules = normalizedMods;
        }
      }

      if (
        parsedUpdatedConfig.subscription_billing &&
        typeof parsedUpdatedConfig.subscription_billing === 'object'
      ) {
        mergedConfig.subscription_billing = parsedUpdatedConfig.subscription_billing;
      }

      delete mergedConfig.auto_deactivated_month;
      delete mergedConfig.auto_deactivated_at;

      const computedSubEnd = computeSubscriptionEndFromMonths(mergedPaidMonths);
      const finalSubEnd = pickLaterSubscriptionEnd(existingInst.subscription_end, computedSubEnd);

      // 1. Update Institution atomically with fresh merged config & non-shortened subscription_end
      const instUpdatePayload: Record<string, any> = {
        config_json: mergedConfig,
        is_active: true,
        status: 'active'
      };
      if (Object.prototype.hasOwnProperty.call(body, 'custom_subscription_fee')) {
        const rawFee = body.custom_subscription_fee;
        instUpdatePayload.custom_subscription_fee =
          rawFee === null || rawFee === '' || rawFee === undefined
            ? null
            : Math.max(0, Number(rawFee) || 0);
      }
      if (finalSubEnd) {
        instUpdatePayload.subscription_end = finalSubEnd;
      }

      const { data: updatedRow, error: updateError } = await supabase
        .from('institutions')
        .update(instUpdatePayload)
        .eq('id', id)
        .select()
        .single();

      if (updateError) throw updateError;

      // 2. Insert Transaction receipt
      const { error: trError } = await supabase.from('transactions').insert({
        transaction_id: `ADMIN_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        institution_id: id,
        amount: numericAmount,
        sender_phone: 'Admin',
        description: description || 'Payment received',
        status: 'approved',
        module: 'subscription',
        metadata: {
          ...incomingMeta,
          payment_method: payment_method || 'Admin Direct'
        }
      });
      if (trError) throw trError;

      const rootId = mergedConfig.parent_institution_id || existingCfg.parent_institution_id || id;
      if (rootId !== id) {
        const { data: rootInst } = await supabase
          .from('institutions')
          .select('config_json, subscription_end')
          .eq('id', rootId)
          .maybeSingle();
        if (rootInst) {
          const rootCfg = parseConfigJson(rootInst.config_json);
          const mergedRootMonths = Array.from(
            new Set([
              ...(Array.isArray(rootCfg.paid_months) ? rootCfg.paid_months : []),
              ...mergedPaidMonths
            ])
          ).sort();
          const rootComputedEnd = computeSubscriptionEndFromMonths(mergedRootMonths) || finalSubEnd;
          const rootSubEnd = pickLaterSubscriptionEnd(rootInst.subscription_end, rootComputedEnd);
          const nextRootCfg: Record<string, any> = {
            ...rootCfg,
            paid_months: mergedRootMonths,
            package_name: mergedConfig.package_name ?? rootCfg.package_name,
            package_rate: mergedConfig.package_rate ?? rootCfg.package_rate,
            subscription_type: mergedConfig.subscription_type ?? rootCfg.subscription_type,
            subscription_note: mergedConfig.subscription_note ?? rootCfg.subscription_note,
            due_amount: mergedConfig.due_amount ?? rootCfg.due_amount
          };
          delete nextRootCfg.auto_deactivated_month;
          delete nextRootCfg.auto_deactivated_at;

          await supabase
            .from('institutions')
            .update({
              is_active: true,
              status: 'active',
              ...(rootSubEnd ? { subscription_end: rootSubEnd } : {}),
              config_json: nextRootCfg
            })
            .eq('id', rootId);
        }
      }

      await syncChildBranchesWithParentSubscription(supabase, rootId, {
        configUpdates: mergedConfig,
        ...(finalSubEnd ? { subscription_end: finalSubEnd } : {}),
        is_active: true,
        status: 'active'
      });

      serverAdminCache.invalidate();
      return res.status(200).json({
        success: true,
        subscription_end: finalSubEnd,
        institution: updatedRow
      });
    }

    if (action === 'get_user_stats') {
      const { id } = body;
      if (!id) return res.status(400).json({ error: 'User ID is required' });

      try {
        const { data: inst } = await supabase
          .from('institutions')
          .select('id, config_json')
          .eq('id', id)
          .maybeSingle();

        const instCfg = parseConfigJson(inst?.config_json);
        let targetIds = [id];
        if (!instCfg?.parent_institution_id) {
          const { data: children } = await supabase
            .from('institutions')
            .select('id')
            .filter('config_json->>parent_institution_id', 'eq', id);
          if (children && children.length > 0) {
            targetIds = [id, ...children.map((c: any) => c.id)];
          }
        }

        const [stdRes, clsRes] = await Promise.all([
          supabase.from('students').select('*', { count: 'exact', head: true }).in('institution_id', targetIds).not('class_id', 'is', null),
          supabase.from('classes').select('*', { count: 'exact', head: true }).in('institution_id', targetIds)
        ]);

        return res.status(200).json({
          students: stdRes.count || 0,
          classes: clsRes.count || 0
        });
      } catch (statsErr: any) {
        console.error('Error fetching stats for user:', id, statsErr);
        return res.status(200).json({ students: 0, classes: 0 });
      }
    }

    if (action === 'assign_voice') {
      const { institution_id, voice_id, voice_name, preview_url, file_url, provider_status, duration } = body;
      const parsedDuration =
        duration !== undefined && duration !== null && !isNaN(Number(duration)) && Number(duration) > 0
          ? Math.round(Number(duration))
          : null;
      
      let insertInstId = institution_id;
      if (institution_id === 'system') {
        const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
        let sysId = sysInst && sysInst[0]?.id;
        if (!sysId) {
          const { data: newSys, error: sysError } = await supabase.from('institutions').insert({
            name: 'SYSTEM_GLOBAL_INTERNAL',
            address: 'System',
            phone: '00000000000',
            institution_type: 'system',
            is_active: true,
            is_super_admin: false,
            theme: 'default'
          }).select('id').single();
          if (sysError) throw sysError;
          sysId = newSys?.id;
        }
        insertInstId = sysId;
      }

      let finalFileUrl = (file_url || preview_url || '').trim();

      // Fallback: If URL was missing, fetch latest URL from Awaj Digital API directly
      if (!finalFileUrl && voice_id) {
        try {
          const token = (process.env.AWAJ_API_TOKEN || '').trim();
          if (token) {
            const awajRes = await fetch('https://api.awajdigital.com/api/voices', {
              headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json'
              }
            });
            if (awajRes.ok) {
              const awajData = await awajRes.json();
              const voiceList = Array.isArray(awajData) ? awajData : (awajData.voices || awajData.data || []);
              const matched = voiceList.find((v: any) => v.id?.toString() === voice_id.toString() || v.name?.toLowerCase() === (voice_name || '').toLowerCase());
              if (matched) {
                finalFileUrl = (matched.previewUrl || matched.preview_url || matched.file_url || matched.url || '').trim();
              }
            }
          }
        } catch (e: any) {
          console.warn('Fallback voice lookup in assign_voice failed:', e.message);
        }
      }

      const { data, error } = await supabase.from('voice_templates').insert({
        institution_id: insertInstId,
        title: voice_name,
        file_url: finalFileUrl,
        admin_status: 'approved',
        provider_status: provider_status || 'approved',
        provider_voice_id: voice_id ? voice_id.toString() : null,
        provider_voice_name: voice_name,
        ...(parsedDuration ? { duration: parsedDuration } : {})
      }).select().single();

      if (error) throw error;
      return res.status(200).json({ success: true, data });
    }

    const removeVoiceStorageFiles = async (rows: Array<{ file_url?: string | null }>) => {
      const byBucket: Record<string, string[]> = {};
      for (const r of rows || []) {
        const cleanUrl = String(r?.file_url || '').split('?')[0].trim();
        if (!cleanUrl || !cleanUrl.includes('supabase.co')) continue;
        const match = cleanUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
        if (match && match[1] && match[2]) {
          const b = decodeURIComponent(match[1]);
          const p = decodeURIComponent(match[2]);
          byBucket[b] = byBucket[b] || [];
          byBucket[b].push(p);
        } else {
          const fileName = cleanUrl.split('/').pop();
          if (fileName) {
            byBucket['voice-templates'] = byBucket['voice-templates'] || [];
            byBucket['voice-templates'].push(`voices/${decodeURIComponent(fileName)}`);
          }
        }
      }
      for (const [bucket, paths] of Object.entries(byBucket)) {
        if (paths.length > 0) {
          try {
            await supabase.storage.from(bucket).remove(Array.from(new Set(paths)));
          } catch (sErr) {
            console.warn('Supabase voice storage cleanup warning:', sErr);
          }
        }
      }
    };

    if (action === 'unassign_voice') {
      const { id } = body;
      const { data: rowsToDel } = await supabase.from('voice_templates').select('id, file_url').eq('id', id);
      if (rowsToDel && rowsToDel.length > 0) {
        await removeVoiceStorageFiles(rowsToDel);
      }
      const { error } = await supabase.from('voice_templates').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'delete_voice_assignments') {
      const { voice_id } = body;
      if (voice_id) {
        const vIdStr = voice_id.toString().trim();
        const isUuidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vIdStr);
        const safeId = vIdStr.replace(/[,()]/g, '').trim();
        if (safeId) {
          const orFilter = isUuidId
            ? `provider_voice_id.eq.${safeId},id.eq.${safeId}`
            : `provider_voice_id.eq.${safeId}`;
          const { data: rowsToDel } = await supabase
            .from('voice_templates')
            .select('id, file_url')
            .or(orFilter);
          if (rowsToDel && rowsToDel.length > 0) {
            await removeVoiceStorageFiles(rowsToDel);
          }
          const { error } = await supabase
            .from('voice_templates')
            .delete()
            .or(orFilter);
          if (error) console.warn('Supabase delete voice_templates error:', error);
        }
      }
      return res.status(200).json({ success: true });
    }


    if (action === 'get_marketers') {
      const { data: marketerProfiles, error: mError } = await supabase
        .from('profiles')
        .select('*')
        .eq('role', 'marketer')
        .order('created_at', { ascending: false });

      if (mError) throw mError;

      let userMap = new Map<string, { email: string; mobile: string }>();
      try {
        const { data: authUsers } = await supabase.auth.admin.listUsers({ perPage: 1000 });
        if (authUsers?.users) {
          authUsers.users.forEach(u => {
            if (u.id) {
              userMap.set(u.id, {
                email: u.email || '',
                mobile: u.user_metadata?.mobile || u.phone || ''
              });
            }
          });
        }
      } catch (authListErr) {
        console.warn('Could not list auth users in get_marketers:', authListErr);
      }

      // Count assigned institutions & map institutions to marketers for revenue/commission stats
      const { data: allInsts } = await supabase
        .from('institutions')
        .select('id, name, config_json')
        .eq('is_super_admin', false)
        .neq('name', 'SYSTEM_GLOBAL_INTERNAL');

      const marketerInstCount = new Map<string, number>();
      const instToMarketerMap = new Map<string, { marketerId: string; customRate?: number; customDeduction?: number }>();
      const allAssignedInstIds: string[] = [];

      (allInsts || []).forEach((inst: any) => {
        let cfg = inst.config_json;
        if (typeof cfg === 'string') {
          try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
        }
        const mId = cfg?.marketer_id;
        if (mId) {
          marketerInstCount.set(mId, (marketerInstCount.get(mId) || 0) + 1);
          instToMarketerMap.set(inst.id, {
            marketerId: mId,
            customRate: cfg?.marketer_commission_rate !== undefined && cfg?.marketer_commission_rate !== null && cfg?.marketer_commission_rate !== ''
              ? Number(cfg.marketer_commission_rate)
              : undefined,
            customDeduction: cfg?.marketer_base_deduction !== undefined && cfg?.marketer_base_deduction !== null && cfg?.marketer_base_deduction !== ''
              ? Number(cfg.marketer_base_deduction)
              : undefined
          });
          allAssignedInstIds.push(inst.id);
        }
      });

      const marketerRuleMap = new Map<string, { rate: number; deduction: number }>();
      (marketerProfiles || []).forEach((p: any) => {
        marketerRuleMap.set(p.id, {
          rate: Number(p.permissions?.commission_rate ?? 30),
          deduction: Number(p.permissions?.base_deduction ?? 100)
        });
      });

      const marketerStatsMap = new Map<string, {
        month_collection: number;
        month_commission: number;
        total_collection: number;
        total_commission: number;
      }>();

      if (allAssignedInstIds.length > 0) {
        const { data: txData } = await supabase
          .from('transactions')
          .select('id, institution_id, amount, description, status, created_at, approved_at, module')
          .in('institution_id', allAssignedInstIds)
          .eq('status', 'approved')
          .limit(5000);

        const currentMonthPrefix = new Date().toISOString().slice(0, 7);

        (txData || []).forEach((t: any) => {
          const desc = (t.description || '').toLowerCase();
          const isSub =
            t.module === 'subscription' ||
            desc.includes('subscription') ||
            desc.includes('package') ||
            desc.includes('renew') ||
            desc.includes('প্যাকেজ') ||
            desc.includes('সাবস্ক্রিপশন');
          if (!isSub) return;

          const instAssign = instToMarketerMap.get(t.institution_id);
          if (!instAssign) return;

          const mId = instAssign.marketerId;
          const mRules = marketerRuleMap.get(mId) || { rate: 30, deduction: 100 };
          const rate = instAssign.customRate !== undefined ? instAssign.customRate : mRules.rate;
          const deduction = instAssign.customDeduction !== undefined ? instAssign.customDeduction : mRules.deduction;

          const gross = Number(t.amount) || 0;
          const commissionable = gross > deduction ? gross - deduction : 0;
          const comm = gross > deduction ? Number(((commissionable * rate) / 100).toFixed(2)) : 0;

          const existing = marketerStatsMap.get(mId) || {
            month_collection: 0,
            month_commission: 0,
            total_collection: 0,
            total_commission: 0
          };

          existing.total_collection = Number((existing.total_collection + gross).toFixed(2));
          existing.total_commission = Number((existing.total_commission + comm).toFixed(2));

          const txDateStr = (t.approved_at || t.created_at || '').slice(0, 7);
          if (txDateStr === currentMonthPrefix) {
            existing.month_collection = Number((existing.month_collection + gross).toFixed(2));
            existing.month_commission = Number((existing.month_commission + comm).toFixed(2));
          }

          marketerStatsMap.set(mId, existing);
        });
      }

      const enrichedMarketers = (marketerProfiles || []).map((p: any) => {
        const authInfo = userMap.get(p.id);
        const mobile = p.permissions?.mobile || authInfo?.mobile || '';
        const commission_rate = Number(p.permissions?.commission_rate ?? 30);
        const base_deduction = Number(p.permissions?.base_deduction ?? 100);
        const stats = marketerStatsMap.get(p.id) || {
          month_collection: 0,
          month_commission: 0,
          total_collection: 0,
          total_commission: 0
        };
        return {
          ...p,
          email: authInfo?.email || p.email || '',
          mobile,
          commission_rate,
          base_deduction,
          assigned_count: marketerInstCount.get(p.id) || 0,
          ...stats
        };
      });

      return res.status(200).json({ success: true, marketers: enrichedMarketers });
    }

    if (action === 'get_staff') {
      const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').maybeSingle();
      const sysId = sysInst?.id;

      let profilesQuery = supabase.from('profiles').select('*').in('role', ['manager', 'super_admin']);
      if (sysId) {
        profilesQuery = profilesQuery.or(`institution_id.eq.${sysId},role.eq.manager,role.eq.super_admin`);
      }
      const { data: profileList, error: pError } = await profilesQuery;
      if (pError) throw pError;

      // Filter out marketers from regular staff list unless explicitly requested
      const filteredProfiles = (profileList || []).filter((p: any) => p.role === 'manager' || p.role === 'super_admin');

      // Enrich with emails from Supabase Auth admin
      let userMap = new Map<string, string>();
      try {
        const { data: authUsers } = await supabase.auth.admin.listUsers({ perPage: 1000 });
        if (authUsers?.users) {
          authUsers.users.forEach(u => {
            if (u.id && u.email) userMap.set(u.id, u.email);
          });
        }
      } catch (authListErr) {
        console.warn('Could not list auth users in get_staff:', authListErr);
      }

      const enrichedStaff = filteredProfiles.map(p => ({
        ...p,
        email: userMap.get(p.id) || p.email || ''
      }));

      return res.status(200).json({ success: true, staff: enrichedStaff });
    }

    if (action === 'create_staff') {
      const { name, email, mobile, password, role, permissions } = body;

      if (!name || !email || !password || !role) {
        return res.status(400).json({ error: 'সকল ঘর পূরণ করুন (Missing required fields)' });
      }

      const trimmedEmail = email.trim().toLowerCase();
      const trimmedPassword = password.trim();
      const trimmedMobile = mobile ? String(mobile).trim() : '';

      if (trimmedPassword.length < 6) {
        return res.status(400).json({ error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (Password must be at least 6 characters)' });
      }

      let userId: string = '';

      // 1. Create auth user or update password if email already registered
      const { data: authData, error: authError } = await supabase.auth.admin.createUser({
        email: trimmedEmail,
        password: trimmedPassword,
        email_confirm: true,
        user_metadata: { name: name.trim(), ...(trimmedMobile ? { mobile: trimmedMobile } : {}) }
      });

      if (authError) {
        const errMsg = authError.message?.toLowerCase() || '';
        const isAlreadyRegistered = errMsg.includes('already') || 
                                    errMsg.includes('exists') || 
                                    errMsg.includes('registered') ||
                                    (authError as any).status === 422;

        if (isAlreadyRegistered) {
          // Find existing user by email
          const { data: userList } = await supabase.auth.admin.listUsers({ perPage: 1000 });
          const existingUser = userList?.users?.find(u => u.email?.trim().toLowerCase() === trimmedEmail);
          
          if (existingUser) {
            userId = existingUser.id;
            const { error: updateErr } = await supabase.auth.admin.updateUserById(userId, {
              password: trimmedPassword,
              email_confirm: true,
              user_metadata: { name: name.trim(), ...(trimmedMobile ? { mobile: trimmedMobile } : {}) }
            });
            if (updateErr) throw updateErr;
          } else {
            throw authError;
          }
        } else {
          throw authError;
        }
      } else {
        userId = authData.user.id;
      }

      // Ensure user email is confirmed
      try {
        await supabase.auth.admin.updateUserById(userId, {
          email_confirm: true
        });
      } catch (e) {
        console.warn('Could not confirm email for new staff:', e);
      }

      // 2. Find system institution ID
      const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').maybeSingle();
      let sysId = sysInst?.id;

      if (!sysId) {
        // Create if missing
        const { data: newSys } = await supabase.from('institutions').insert([{
          name: 'SYSTEM_GLOBAL_INTERNAL',
          institution_type: 'system',
          is_active: true,
          is_super_admin: false,
          theme: 'default'
        }]).select('id').single();
        sysId = newSys?.id;
      }

      const finalPermissions: any = {
        ...(permissions || {}),
        ...(trimmedMobile ? { mobile: trimmedMobile } : {})
      };

      if (role === 'marketer') {
        finalPermissions.commission_rate = body.commission_rate !== undefined ? Number(body.commission_rate) : (finalPermissions.commission_rate ?? 30);
        finalPermissions.base_deduction = body.base_deduction !== undefined ? Number(body.base_deduction) : (finalPermissions.base_deduction ?? 100);
      }

      // 3. Create or update profile with assigned permissions
      const { error: profileError } = await supabase.from('profiles').upsert({
        id: userId,
        institution_id: sysId,
        full_name: name.trim(),
        role: role, // 'manager', 'super_admin', or 'marketer'
        permissions: finalPermissions,
        is_active: true
      });

      if (profileError) throw profileError;

      return res.status(200).json({ success: true, user_id: userId, email: trimmedEmail });
    }

    if (action === 'update_staff') {
      const { id, name, mobile, role, permissions, is_active, password } = body;

      if (!id) {
        return res.status(400).json({ error: 'Staff ID is required' });
      }

      // 1. If password is provided, update password in Auth
      if (password && typeof password === 'string' && password.trim().length > 0) {
        const trimmedPassword = password.trim();
        if (trimmedPassword.length < 6) {
          return res.status(400).json({ error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (Password must be at least 6 characters)' });
        }

        const { error: passError } = await supabase.auth.admin.updateUserById(id, {
          password: trimmedPassword,
          email_confirm: true
        });

        if (passError) {
          console.error('Error updating staff password in Auth:', passError);
          throw new Error(`পাসওয়ার্ড আপডেট করতে সমস্যা হয়েছে: ${passError.message}`);
        }
      }

      // 2. Update user_metadata in Auth if name or mobile provided
      if ((name && typeof name === 'string' && name.trim()) || mobile !== undefined) {
        try {
          const metaUpdate: any = {};
          if (name && typeof name === 'string' && name.trim()) metaUpdate.name = name.trim();
          if (mobile !== undefined) metaUpdate.mobile = String(mobile).trim();
          await supabase.auth.admin.updateUserById(id, {
            user_metadata: metaUpdate
          });
        } catch (e) {
          console.warn('Could not update Auth user_metadata:', e);
        }
      }

      // 3. Update profile record
      const updateData: any = {};
      if (name !== undefined) updateData.full_name = name.trim();
      if (role !== undefined) updateData.role = role;
      if (permissions !== undefined || mobile !== undefined || body.commission_rate !== undefined || body.base_deduction !== undefined) {
        const { data: existingProf } = await supabase.from('profiles').select('permissions').eq('id', id).maybeSingle();
        const mergedPerms: any = {
          ...(existingProf?.permissions || {}),
          ...(permissions || {})
        };
        if (mobile !== undefined) mergedPerms.mobile = String(mobile).trim();
        if (body.commission_rate !== undefined) mergedPerms.commission_rate = Number(body.commission_rate);
        if (body.base_deduction !== undefined) mergedPerms.base_deduction = Number(body.base_deduction);
        updateData.permissions = mergedPerms;
      }
      if (is_active !== undefined) updateData.is_active = is_active;

      const { error: profileError } = await supabase
        .from('profiles')
        .update(updateData)
        .eq('id', id);

      if (profileError) throw profileError;

      return res.status(200).json({ success: true, message: 'তথ্য ও পাসওয়ার্ড সফলভাবে আপডেট হয়েছে।' });
    }

    if (action === 'delete_staff') {
      const { id } = body;
      if (!id) return res.status(400).json({ error: 'Staff ID is required' });

      // Delete from Auth
      try {
        await supabase.auth.admin.deleteUser(id);
      } catch (authDelErr) {
        console.warn('Could not delete user from Auth:', authDelErr);
      }

      // Delete from profiles
      const { error: profDelErr } = await supabase.from('profiles').delete().eq('id', id);
      if (profDelErr) throw profDelErr;

      return res.status(200).json({ success: true, message: 'সফলভাবে ডিলিট করা হয়েছে।' });
    }

    const normalizeAcademicYearNameLocal = (raw: string | null | undefined): string => {
      const bn: Record<string, string> = {
        '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
        '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
      };
      return String(raw ?? '')
        .replace(/[০-৯]/g, (ch) => bn[ch] ?? ch)
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
    };

    const isMissingColumnOrTable = (err: any) => {
      const code = String(err?.code || '');
      const msg = String(err?.message || '').toLowerCase();
      return (
        code === '42703' ||
        code === '42P01' ||
        code === 'PGRST204' ||
        code === 'PGRST205' ||
        msg.includes('does not exist') ||
        msg.includes('could not find')
      );
    };

    if (action === 'get_institution_academic_years') {
      const targetInstId = String(body.institution_id || body.id || '').trim();
      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, name, config_json')
        .eq('id', targetInstId)
        .maybeSingle();

      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });

      const instCfg = parseConfigJson(inst.config_json);

      const safeFetchYearIds = async (tableName: string): Promise<Array<{ academic_year_id: string | null }>> => {
        try {
          const rows = await fetchAllRows<{ academic_year_id: string | null }>((from, to) =>
            supabase
              .from(tableName)
              .select('academic_year_id')
              .eq('institution_id', targetInstId)
              .range(from, to)
          );
          return rows || [];
        } catch (err: any) {
          if (isMissingColumnOrTable(err)) return [];
          console.warn(`[get_institution_academic_years] Optional count skipped for ${tableName}:`, err?.message || err);
          return [];
        }
      };

      const [{ data: years, error: yearsErr }, studentRows, feeRows, examRows, feeStructRows, classesRes] = await Promise.all([
        supabase
          .from('academic_years')
          .select('*')
          .eq('institution_id', targetInstId)
          .order('start_date', { ascending: false }),
        fetchAllRows<{ academic_year_id: string | null }>((from, to) =>
          supabase
            .from('students')
            .select('academic_year_id')
            .eq('institution_id', targetInstId)
            .range(from, to)
        ),
        safeFetchYearIds('fees'),
        safeFetchYearIds('exams'),
        safeFetchYearIds('fee_structures'),
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', targetInstId)
          .order('sort_order', { ascending: true })
      ]);

      if (yearsErr) throw yearsErr;

      const countsByYear: Record<string, number> = {};
      const linkedCountsByYear: Record<string, { students: number; fees: number; exams: number; fee_structures: number }> = {};
      const ensureLinkedBucket = (yId: string) => {
        if (!linkedCountsByYear[yId]) {
          linkedCountsByYear[yId] = { students: 0, fees: 0, exams: 0, fee_structures: 0 };
        }
        return linkedCountsByYear[yId];
      };

      let unassignedCount = 0;
      for (const s of studentRows || []) {
        if (s.academic_year_id) {
          countsByYear[s.academic_year_id] = (countsByYear[s.academic_year_id] || 0) + 1;
          ensureLinkedBucket(s.academic_year_id).students += 1;
        } else {
          unassignedCount += 1;
        }
      }
      for (const r of feeRows) {
        if (r.academic_year_id) ensureLinkedBucket(r.academic_year_id).fees += 1;
      }
      for (const r of examRows) {
        if (r.academic_year_id) ensureLinkedBucket(r.academic_year_id).exams += 1;
      }
      for (const r of feeStructRows) {
        if (r.academic_year_id) ensureLinkedBucket(r.academic_year_id).fee_structures += 1;
      }

      const activeYearRow = (years || []).find((y: any) => y.status === 'active') || null;
      return res.status(200).json({
        success: true,
        years: years || [],
        classes: classesRes.data || [],
        counts_by_year: countsByYear,
        linked_counts_by_year: linkedCountsByYear,
        unassigned_students_count: unassignedCount,
        total_students_count: (studentRows || []).length,
        active_academic_year_id: instCfg.active_academic_year_id || activeYearRow?.id || null,
      });
    }

    if (action === 'upsert_institution_academic_year') {
      const allowed = await ensureManagerWriteAccess(['institution_info', 'institutions']);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: আপনার শিক্ষাবর্ষ পরিবর্তন করার অনুমতি নেই' });
      }

      const targetInstId = String(body.institution_id || body.id || '').trim();
      const yearId = body.year_id ? String(body.year_id).trim() : '';
      const yearName = String(body.year_name || '').trim();
      const startDate = String(body.start_date || '').trim();
      const endDate = String(body.end_date || '').trim();
      const hijriStartDate = body.hijri_start_date ? String(body.hijri_start_date).trim() : null;
      const hijriEndDate = body.hijri_end_date ? String(body.hijri_end_date).trim() : null;
      const requestedStatus = body.status === 'active' ? 'active' : body.status === 'archived' ? 'archived' : undefined;

      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });
      if (!yearName || !startDate || !endDate) {
        return res.status(400).json({ error: 'শিক্ষাবর্ষের নাম, শুরুর তারিখ ও শেষের তারিখ আবশ্যক' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        return res.status(400).json({ error: 'তারিখের ফরম্যাট YYYY-MM-DD হতে হবে' });
      }
      if (startDate > endDate) {
        return res.status(400).json({ error: 'শুরুর তারিখ শেষের তারিখের চেয়ে বড় হতে পারবে না' });
      }

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, config_json')
        .eq('id', targetInstId)
        .maybeSingle();

      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });

      const existingYearsRes = await supabase
        .from('academic_years')
        .select('id, year_name, status')
        .eq('institution_id', targetInstId);
      if (existingYearsRes.error) throw existingYearsRes.error;
      const existingYears = existingYearsRes.data || [];

      const normalizedIncomingName = normalizeAcademicYearNameLocal(yearName);
      const duplicateYear = existingYears.find(
        (y: any) => y.id !== yearId && normalizeAcademicYearNameLocal(y.year_name) === normalizedIncomingName
      );
      if (duplicateYear) {
        return res.status(400).json({
          error: `এই নামে (${yearName}) ইতিমধ্যে একটি শিক্ষাবর্ষ তৈরি করা আছে! একই শিক্ষাবর্ষ দ্বিতীয়বার তৈরি করা যাবে না।`,
        });
      }

      const isFirstYear = existingYears.length === 0 && !yearId;
      const effectiveStatus: 'active' | 'archived' = requestedStatus || (isFirstYear ? 'active' : 'archived');

      if (effectiveStatus === 'active') {
        const { error: archErr } = await supabase
          .from('academic_years')
          .update({ status: 'archived' })
          .eq('institution_id', targetInstId);
        if (archErr) throw archErr;
      }

      const payload: Record<string, any> = {
        year_name: yearName,
        start_date: startDate,
        end_date: endDate,
        hijri_start_date: hijriStartDate,
        hijri_end_date: hijriEndDate,
        status: effectiveStatus,
      };

      const isMissingCol = (err: any) => {
        const code = String(err?.code || '');
        const msg = String(err?.message || '').toLowerCase();
        return code === '42703' || code === 'PGRST204' || msg.includes('does not exist') || msg.includes('could not find');
      };

      let savedYear: any = null;
      if (yearId) {
        const { data: existingYear } = await supabase
          .from('academic_years')
          .select('id')
          .eq('id', yearId)
          .eq('institution_id', targetInstId)
          .maybeSingle();
        if (!existingYear) {
          return res.status(404).json({ error: 'Academic year not found for this institution' });
        }

        let updRes = await supabase
          .from('academic_years')
          .update(payload)
          .eq('id', yearId)
          .eq('institution_id', targetInstId)
          .select()
          .single();

        if (updRes.error && isMissingCol(updRes.error)) {
          const { hijri_start_date: _hs, hijri_end_date: _he, ...legacyPayload } = payload;
          updRes = await supabase
            .from('academic_years')
            .update(legacyPayload)
            .eq('id', yearId)
            .eq('institution_id', targetInstId)
            .select()
            .single();
        }
        if (updRes.error) throw updRes.error;
        savedYear = updRes.data;
      } else {
        const insertPayload: Record<string, any> = { institution_id: targetInstId, ...payload };
        let insRes = await supabase
          .from('academic_years')
          .insert(insertPayload)
          .select()
          .single();

        if (insRes.error && isMissingCol(insRes.error)) {
          const { hijri_start_date: _hs, hijri_end_date: _he, ...legacyInsert } = insertPayload;
          insRes = await supabase
            .from('academic_years')
            .insert(legacyInsert)
            .select()
            .single();
        }
        if (insRes.error) throw insRes.error;
        savedYear = insRes.data;
      }

      if (savedYear && effectiveStatus === 'active') {
        const instCfg = parseConfigJson(inst.config_json);
        const updatedConfig = {
          ...instCfg,
          academic_year_start: savedYear.start_date,
          active_academic_year_id: savedYear.id,
        };
        const { error: cfgErr } = await supabase
          .from('institutions')
          .update({ config_json: updatedConfig })
          .eq('id', targetInstId);
        if (cfgErr) throw cfgErr;
      }

      return res.status(200).json({ success: true, year: savedYear });
    }

    if (action === 'delete_institution_academic_year') {
      const allowed = await ensureManagerWriteAccess(['institution_info', 'institutions']);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: শুধুমাত্র সুপার অ্যাডমিন / অনুমোদিত ম্যানেজার শিক্ষাবর্ষ ডিলিট করতে পারবেন' });
      }

      const targetInstId = String(body.institution_id || body.id || '').trim();
      const yearId = String(body.year_id || '').trim();
      if (!targetInstId || !yearId) {
        return res.status(400).json({ error: 'Institution ID এবং Year ID আবশ্যক' });
      }

      const [{ data: inst, error: instErr }, { data: targetYear, error: yrErr }] = await Promise.all([
        supabase
          .from('institutions')
          .select('id, config_json')
          .eq('id', targetInstId)
          .maybeSingle(),
        supabase
          .from('academic_years')
          .select('*')
          .eq('id', yearId)
          .eq('institution_id', targetInstId)
          .maybeSingle(),
      ]);

      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });
      if (yrErr) throw yrErr;
      if (!targetYear) {
        return res.status(404).json({ error: 'এই প্রতিষ্ঠানের জন্য শিক্ষাবর্ষটি পাওয়া যায়নি' });
      }

      const { data: allInstYears, error: allYrsErr } = await supabase
        .from('academic_years')
        .select('*')
        .eq('institution_id', targetInstId)
        .order('start_date', { ascending: false });
      if (allYrsErr) throw allYrsErr;

      const remainingYears = (allInstYears || []).filter((y: any) => y.id !== yearId);
      const fallbackYear =
        remainingYears.find((y: any) => y.status === 'active') || remainingYears[0] || null;
      const fallbackYearId: string | null = fallbackYear ? fallbackYear.id : null;

      // Count students in deleted year before reassigning (NEVER delete students/fees/ledger/attendance)
      const { count: studentCountBefore } = await supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('institution_id', targetInstId)
        .eq('academic_year_id', yearId);

      const safeReassignYearColumn = async (tableName: string) => {
        const { error: updErr } = await supabase
          .from(tableName)
          .update({ academic_year_id: fallbackYearId })
          .eq('institution_id', targetInstId)
          .eq('academic_year_id', yearId);
        if (updErr && !isMissingColumnOrTable(updErr)) {
          throw updErr;
        }
      };

      // 1. Preserve ALL core student & financial/attendance rows by reassigning academic_year_id
      await safeReassignYearColumn('students');
      await safeReassignYearColumn('fees');
      await safeReassignYearColumn('ledger');
      await safeReassignYearColumn('attendance');

      // 2. fee_structures: delete unreferenced rows for this year, else reassign academic_year_id
      try {
        const { data: yearFeeStructs, error: fsErr } = await supabase
          .from('fee_structures')
          .select('id')
          .eq('institution_id', targetInstId)
          .eq('academic_year_id', yearId);

        if (fsErr && !isMissingColumnOrTable(fsErr)) {
          throw fsErr;
        }
        const fsIds = (yearFeeStructs || []).map((r: any) => r.id).filter(Boolean);
        if (fsIds.length > 0) {
          const referencedFsIds = new Set<string>();
          for (let i = 0; i < fsIds.length; i += 200) {
            const chunk = fsIds.slice(i, i + 200);
            const { data: usedRows, error: usedErr } = await supabase
              .from('fees')
              .select('fee_structure_id')
              .eq('institution_id', targetInstId)
              .in('fee_structure_id', chunk);
            if (!usedErr && Array.isArray(usedRows)) {
              for (const u of usedRows) {
                if (u.fee_structure_id) referencedFsIds.add(String(u.fee_structure_id));
              }
            } else if (usedErr && !isMissingColumnOrTable(usedErr)) {
              throw usedErr;
            }
          }

          const toDeleteFs = fsIds.filter((id: string) => !referencedFsIds.has(String(id)));
          const toReassignFs = fsIds.filter((id: string) => referencedFsIds.has(String(id)));

          if (toDeleteFs.length > 0) {
            const { error: delFsErr } = await supabase
              .from('fee_structures')
              .delete()
              .eq('institution_id', targetInstId)
              .in('id', toDeleteFs);
            if (delFsErr) throw delFsErr;
          }
          if (toReassignFs.length > 0) {
            const { error: updFsErr } = await supabase
              .from('fee_structures')
              .update({ academic_year_id: fallbackYearId })
              .eq('institution_id', targetInstId)
              .in('id', toReassignFs);
            if (updFsErr && !isMissingColumnOrTable(updFsErr)) throw updFsErr;
          }
        }
      } catch (fsCleanupErr: any) {
        if (!isMissingColumnOrTable(fsCleanupErr)) throw fsCleanupErr;
      }

      // 3. exams: delete 0-mark exams (+ subjects), reassign exams with marks
      try {
        const { data: yearExams, error: exErr } = await supabase
          .from('exams')
          .select('id')
          .eq('institution_id', targetInstId)
          .eq('academic_year_id', yearId);

        if (exErr && !isMissingColumnOrTable(exErr)) {
          throw exErr;
        }
        for (const ex of yearExams || []) {
          const { count: markCount, error: mErr } = await supabase
            .from('exam_marks')
            .select('id', { count: 'exact', head: true })
            .eq('exam_id', ex.id);
          if (mErr && !isMissingColumnOrTable(mErr)) throw mErr;

          if (!markCount || markCount === 0) {
            const { error: subDelErr } = await supabase.from('exam_subjects').delete().eq('exam_id', ex.id);
            if (subDelErr && !isMissingColumnOrTable(subDelErr)) throw subDelErr;
            const { error: bSubDelErr } = await supabase.from('befaq_subjects').delete().eq('exam_id', ex.id);
            if (bSubDelErr && !isMissingColumnOrTable(bSubDelErr)) throw bSubDelErr;
            const { error: exDelErr } = await supabase
              .from('exams')
              .delete()
              .eq('id', ex.id)
              .eq('institution_id', targetInstId);
            if (exDelErr) throw exDelErr;
          } else {
            const { error: exUpdErr } = await supabase
              .from('exams')
              .update({ academic_year_id: fallbackYearId })
              .eq('id', ex.id)
              .eq('institution_id', targetInstId);
            if (exUpdErr && !isMissingColumnOrTable(exUpdErr)) throw exUpdErr;
          }
        }
      } catch (exCleanupErr: any) {
        if (!isMissingColumnOrTable(exCleanupErr)) throw exCleanupErr;
      }

      // 4. befaq_exams: delete 0-mark exams (+ subjects), reassign exams with marks
      try {
        const { data: yearBefaqExams, error: bExErr } = await supabase
          .from('befaq_exams')
          .select('id')
          .eq('institution_id', targetInstId)
          .eq('academic_year_id', yearId);

        if (bExErr && !isMissingColumnOrTable(bExErr)) {
          throw bExErr;
        }
        for (const bex of yearBefaqExams || []) {
          const { count: bResCount, error: brErr } = await supabase
            .from('befaq_results')
            .select('id', { count: 'exact', head: true })
            .eq('exam_id', bex.id);
          if (brErr && !isMissingColumnOrTable(brErr)) throw brErr;

          let totalMarks = bResCount || 0;
          if (totalMarks === 0) {
            const { count: bMarkCount, error: bmErr } = await supabase
              .from('befaq_exam_marks')
              .select('id', { count: 'exact', head: true })
              .eq('exam_id', bex.id);
            if (bmErr && !isMissingColumnOrTable(bmErr)) throw bmErr;
            totalMarks += bMarkCount || 0;
          }

          if (totalMarks === 0) {
            const { error: bsDelErr } = await supabase.from('befaq_subjects').delete().eq('exam_id', bex.id);
            if (bsDelErr && !isMissingColumnOrTable(bsDelErr)) throw bsDelErr;
            const { error: bexDelErr } = await supabase
              .from('befaq_exams')
              .delete()
              .eq('id', bex.id)
              .eq('institution_id', targetInstId);
            if (bexDelErr) throw bexDelErr;
          } else {
            const { error: bexUpdErr } = await supabase
              .from('befaq_exams')
              .update({ academic_year_id: fallbackYearId })
              .eq('id', bex.id)
              .eq('institution_id', targetInstId);
            if (bexUpdErr && !isMissingColumnOrTable(bexUpdErr)) throw bexUpdErr;
          }
        }
      } catch (bExCleanupErr: any) {
        if (!isMissingColumnOrTable(bExCleanupErr)) throw bExCleanupErr;
      }

      // 5. Delete referencing promotion_logs (primary + legacy column names)
      try {
        const { error: pl1 } = await supabase
          .from('promotion_logs')
          .delete()
          .eq('institution_id', targetInstId)
          .eq('academic_year_from', yearId);
        if (pl1 && !isMissingColumnOrTable(pl1)) throw pl1;

        const { error: pl2 } = await supabase
          .from('promotion_logs')
          .delete()
          .eq('institution_id', targetInstId)
          .eq('academic_year_to', yearId);
        if (pl2 && !isMissingColumnOrTable(pl2)) throw pl2;

        if ((pl1 && isMissingColumnOrTable(pl1)) || (pl2 && isMissingColumnOrTable(pl2))) {
          const { error: plLeg1 } = await supabase
            .from('promotion_logs')
            .delete()
            .eq('institution_id', targetInstId)
            .eq('academic_year_from_id', yearId);
          if (plLeg1 && !isMissingColumnOrTable(plLeg1)) throw plLeg1;

          const { error: plLeg2 } = await supabase
            .from('promotion_logs')
            .delete()
            .eq('institution_id', targetInstId)
            .eq('academic_year_to_id', yearId);
          if (plLeg2 && !isMissingColumnOrTable(plLeg2)) throw plLeg2;
        }
      } catch (plErr: any) {
        if (!isMissingColumnOrTable(plErr)) throw plErr;
      }

      // 6. Delete the academic_years row
      const { error: deleteYearErr } = await supabase
        .from('academic_years')
        .delete()
        .eq('id', yearId)
        .eq('institution_id', targetInstId);
      if (deleteYearErr) throw deleteYearErr;

      // 7. If deleted year was active (or referenced in config_json), sync fallback year
      const instCfg = parseConfigJson(inst.config_json);
      const wasActive = targetYear.status === 'active' || instCfg.active_academic_year_id === yearId;
      if (wasActive) {
        const nextConfig: Record<string, any> = { ...instCfg };
        if (fallbackYear) {
          if (fallbackYear.status !== 'active') {
            const { error: promoteErr } = await supabase
              .from('academic_years')
              .update({ status: 'active' })
              .eq('id', fallbackYear.id)
              .eq('institution_id', targetInstId);
            if (promoteErr) throw promoteErr;
            fallbackYear.status = 'active';
          }
          nextConfig.active_academic_year_id = fallbackYear.id;
          nextConfig.academic_year_start = fallbackYear.start_date;
          nextConfig.academic_year_end = fallbackYear.end_date;
        } else {
          delete nextConfig.active_academic_year_id;
          delete nextConfig.academic_year_start;
          delete nextConfig.academic_year_end;
        }
        const { error: cfgUpdErr } = await supabase
          .from('institutions')
          .update({ config_json: nextConfig })
          .eq('id', targetInstId);
        if (cfgUpdErr) throw cfgUpdErr;
      }

      return res.status(200).json({
        success: true,
        deleted_year_id: yearId,
        deleted_year_name: targetYear.year_name,
        fallback_year_id: fallbackYearId,
        fallback_year_name: fallbackYear?.year_name || null,
        reassigned_students_count: studentCountBefore || 0,
      });
    }

    if (action === 'admin_excel_import_students') {
      const allowed = await ensureManagerWriteAccess(['institution_info', 'institutions']);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: আপনার শিক্ষার্থী আপলোড করার অনুমতি নেই' });
      }

      const targetInstId = String(body.institution_id || body.id || '').trim();
      const targetYearId = body.academic_year_id ? String(body.academic_year_id).trim() : null;
      const skipDuplicates = body.skip_duplicates !== false;
      const incomingRows = Array.isArray(body.rows) ? body.rows : [];

      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });
      if (incomingRows.length === 0) return res.status(400).json({ error: 'কোনো শিক্ষার্থীর তথ্য পাওয়া যায়নি' });
      if (incomingRows.length > 5000) {
        return res.status(400).json({ error: 'একবারে সর্বোচ্চ ৫০০০ জন শিক্ষার্থী আপলোড করা যাবে' });
      }

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, name, config_json')
        .eq('id', targetInstId)
        .maybeSingle();
      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });

      if (targetYearId) {
        const { data: yrRow } = await supabase
          .from('academic_years')
          .select('id')
          .eq('id', targetYearId)
          .eq('institution_id', targetInstId)
          .maybeSingle();
        if (!yrRow) {
          return res.status(400).json({ error: 'নির্বাচিত শিক্ষাবর্ষ এই প্রতিষ্ঠানের জন্য সঠিক নয়' });
        }
      }

      // Enforce student_limit respecting shared branch pools
      const instCfg = parseConfigJson(inst.config_json);
      const parentId = instCfg?.parent_institution_id;
      const isBranch = Boolean(parentId && parentId !== targetInstId);
      const rootId = isBranch ? parentId : targetInstId;
      let rootCfg = instCfg;
      if (isBranch) {
        const { data: rootInst } = await supabase
          .from('institutions')
          .select('id, config_json')
          .eq('id', rootId)
          .maybeSingle();
        if (rootInst) rootCfg = parseConfigJson(rootInst.config_json);
      }

      const studentLimit = Number(rootCfg?.student_limit || 0);
      let remainingQuota = Infinity;
      if (studentLimit > 0) {
        const isShared = rootCfg?.shared_branch_student_limit !== false;
        let familyIds = [targetInstId];
        if (isShared) {
          const { data: childBranches } = await supabase
            .from('institutions')
            .select('id')
            .filter('config_json->>parent_institution_id', 'eq', rootId);
          familyIds = Array.from(new Set([rootId, ...(childBranches || []).map((b: any) => b.id)]));
        }
        const { count: activeCount } = await supabase
          .from('students')
          .select('*', { count: 'exact', head: true })
          .in('institution_id', familyIds)
          .neq('is_active', false)
          .not('class_id', 'is', null);
        const currCount = activeCount || 0;
        if (currCount >= studentLimit) {
          return res.status(400).json({
            error: `দুঃখিত, এই প্রতিষ্ঠানের সর্বোচ্চ শিক্ষার্থী সীমা (${studentLimit} জন) ইতিমধ্যেই পূর্ণ হয়ে গেছে (বর্তমান: ${currCount} জন)।`
          });
        }
        remainingQuota = Math.max(0, studentLimit - currCount);
      }

      const normalizeDigits = (val: unknown): string =>
        String(val ?? '')
          .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
          .trim();

      const normalizePhoneKey = (val: unknown): string => {
        const digits = normalizeDigits(val).replace(/\D/g, '');
        if (!digits) return '';
        if (digits.startsWith('880') && digits.length >= 13) return digits.slice(2);
        return digits;
      };

      // Fetch existing classes for this institution
      const { data: existingClasses, error: clsErr } = await supabase
        .from('classes')
        .select('id, class_name, sort_order')
        .eq('institution_id', targetInstId);
      if (clsErr) throw clsErr;

      const classMap = new Map<string, string>();
      let maxSortOrder = 0;
      for (const c of existingClasses || []) {
        if (c?.class_name) classMap.set(String(c.class_name).trim().toLowerCase(), c.id);
        const so = Number(c?.sort_order || 0);
        if (so > maxSortOrder) maxSortOrder = so;
      }

      // Collect missing classes to auto-create
      const missingClassNames: string[] = [];
      const seenNewClassKeys = new Set<string>();
      for (const row of incomingRows) {
        const clsName = String(row?.className || row?.class_name || '').trim();
        const stName = String(row?.studentName || row?.student_name || '').trim();
        const ph = String(row?.phone || row?.guardian_phone || '').trim();
        if (!clsName || !stName || !ph) continue;
        const key = clsName.toLowerCase();
        if (!classMap.has(key) && !seenNewClassKeys.has(key)) {
          seenNewClassKeys.add(key);
          missingClassNames.push(clsName);
        }
      }

      let createdClassesCount = 0;
      if (missingClassNames.length > 0) {
        const newClassPayloads = missingClassNames.map((name, idx) => ({
          institution_id: targetInstId,
          class_name: name,
          sort_order: maxSortOrder + idx + 1,
        }));
        let clsIns = await supabase
          .from('classes')
          .insert(newClassPayloads)
          .select('id, class_name');
        if (clsIns.error && (clsIns.error.code === '42703' || clsIns.error.code === 'PGRST204')) {
          clsIns = await supabase
            .from('classes')
            .insert(missingClassNames.map((name) => ({ institution_id: targetInstId, class_name: name })))
            .select('id, class_name');
        }
        if (clsIns.error) throw clsIns.error;
        for (const nc of clsIns.data || []) {
          if (nc?.class_name) {
            classMap.set(String(nc.class_name).trim().toLowerCase(), nc.id);
            createdClassesCount += 1;
          }
        }
      }

      // Load existing students across all years of institution so (class_id, roll) unique constraint is always respected
      const allInstitutionStudents = await fetchAllRows<{
        id: string;
        class_id: string | null;
        roll: number | null;
        student_name: string | null;
        guardian_phone: string | null;
        academic_year_id: string | null;
      }>((from, to) =>
        supabase
          .from('students')
          .select('id, class_id, roll, student_name, guardian_phone, academic_year_id')
          .eq('institution_id', targetInstId)
          .range(from, to)
      );

      const allExistingClassRollKeys = new Set<string>();
      const existingRollKeys = new Set<string>();
      const existingNamePhoneKeys = new Set<string>();
      for (const s of allInstitutionStudents) {
        if (s.class_id && s.roll !== null && s.roll !== undefined) {
          allExistingClassRollKeys.add(`${s.class_id}|${s.roll}`);
        }
        const matchesTargetYear = !targetYearId || s.academic_year_id === targetYearId;
        if (matchesTargetYear) {
          if (s.class_id && s.roll !== null && s.roll !== undefined) {
            existingRollKeys.add(`${s.class_id}|${s.roll}`);
          }
          const nName = String(s.student_name || '').trim().toLowerCase();
          const nPhone = normalizePhoneKey(s.guardian_phone);
          if (nName && nPhone) {
            existingNamePhoneKeys.add(`${nName}|${nPhone}`);
          }
        }
      }

      const skippedRows: Array<{ row: number; name: string; class: string; reason: string }> = [];
      const toInsert: Array<{ rowNum: number; name: string; className: string; payload: Record<string, any> }> = [];

      for (let i = 0; i < incomingRows.length; i++) {
        const raw = incomingRows[i] || {};
        const rowNum = Number(raw.rowNumber || i + 2);
        const className = String(raw.className || raw.class_name || '').trim();
        const studentName = String(raw.studentName || raw.student_name || '').trim();
        const phone = normalizeDigits(raw.phone || raw.guardian_phone || '').replace(/\s+/g, '');
        const phone2 = normalizeDigits(raw.phone2 || raw.guardian_phone_2 || '').replace(/\s+/g, '');
        const rawRoll = normalizeDigits(raw.roll ?? '');
        const parsedRoll = rawRoll ? parseInt(rawRoll, 10) : NaN;
        const roll = !isNaN(parsedRoll) && parsedRoll >= 0 ? parsedRoll : null;

        if (!className && !studentName && !phone) continue;

        if (!className || !studentName || !phone) {
          const missing: string[] = [];
          if (!className) missing.push('শ্রেণি');
          if (!studentName) missing.push('শিক্ষার্থীর নাম');
          if (!phone) missing.push('মোবাইল নম্বর');
          skippedRows.push({
            row: rowNum,
            name: studentName || 'অজানা',
            class: className || 'অজানা',
            reason: `প্রয়োজনীয় তথ্য (${missing.join(', ')}) অনুপস্থিত`,
          });
          continue;
        }

        const classId = classMap.get(className.toLowerCase());
        if (!classId) {
          skippedRows.push({
            row: rowNum,
            name: studentName,
            class: className,
            reason: 'শ্রেণি তৈরি করা যায়নি',
          });
          continue;
        }

        const rollKey = roll !== null ? `${classId}|${roll}` : '';
        const namePhoneKey = `${studentName.toLowerCase()}|${normalizePhoneKey(phone)}`;

        if (skipDuplicates) {
          const isDupRoll = rollKey && existingRollKeys.has(rollKey);
          const isDupNamePhone = normalizePhoneKey(phone) && existingNamePhoneKeys.has(namePhoneKey);
          if (isDupRoll || isDupNamePhone) {
            skippedRows.push({
              row: rowNum,
              name: studentName,
              class: className,
              reason: isDupRoll
                ? 'এই শ্রেণিতে এই রোল নম্বর ইতিমধ্যেই রয়েছে (ডুপ্লিকেট স্কিপ)'
                : 'একই নাম ও মোবাইল নম্বরের শিক্ষার্থী ইতিমধ্যেই রয়েছে (ডুপ্লিকেট স্কিপ)',
            });
            continue;
          }
        }

        // Always guard DB unique constraint students_class_id_roll_key before inserting
        if (rollKey && allExistingClassRollKeys.has(rollKey)) {
          skippedRows.push({
            row: rowNum,
            name: studentName,
            class: className,
            reason: `এই শ্রেণিতে রোল নম্বর ${roll} ইতিমধ্যেই ডেটাবেজে ব্যবহৃত আছে`,
          });
          continue;
        }

        if (toInsert.length >= remainingQuota) {
          skippedRows.push({
            row: rowNum,
            name: studentName,
            class: className,
            reason: `প্রতিষ্ঠানের সর্বোচ্চ শিক্ষার্থী কোটা (${studentLimit} জন) পূর্ণ হয়ে গেছে`,
          });
          continue;
        }

        if (rollKey) {
          existingRollKeys.add(rollKey);
          allExistingClassRollKeys.add(rollKey);
        }
        if (normalizePhoneKey(phone)) existingNamePhoneKeys.add(namePhoneKey);

        const cleanBioId = normalizeDigits(raw.bioId || raw.biometric_id || '').replace(/\D/g, '');
        const fatherName = String(raw.fatherName || raw.father_name || '').trim();
        const motherName = String(raw.motherName || raw.mother_name || '').trim();
        const guardianName = String(raw.guardianName || raw.guardian_name || fatherName || '').trim();

        const extraTagObj: Record<string, string> = {};
        if (cleanBioId) extraTagObj.biometric_id = cleanBioId;
        if (fatherName) extraTagObj.father_name = fatherName;
        const notesTag = Object.keys(extraTagObj).length > 0 ? `[ADM_EXTRA:${JSON.stringify(extraTagObj)}]` : null;

        const payload: Record<string, any> = {
          institution_id: targetInstId,
          class_id: classId,
          student_name: studentName,
          roll,
          guardian_name: guardianName || null,
          guardian_phone: phone,
          guardian_phone_2: phone2 || null,
          section: String(raw.section || '').trim() || null,
          admission_number: String(raw.admissionNumber || raw.admission_number || '').trim() || null,
          address: String(raw.address || '').trim() || null,
          date_of_birth: String(raw.dob || raw.date_of_birth || '').trim() || null,
          name_en: String(raw.nameEn || raw.name_en || '').trim() || null,
          registration_number: String(raw.regNo || raw.registration_number || '').trim() || null,
          is_active: true,
        };
        if (targetYearId) payload.academic_year_id = targetYearId;
        if (cleanBioId) payload.biometric_id = cleanBioId;
        if (fatherName) payload.father_name = fatherName;
        if (motherName) payload.mother_name = motherName;
        if (notesTag) payload.notes = notesTag;

        toInsert.push({ rowNum, name: studentName, className, payload });
      }

      const optionalColsToStripOnMissing = [
        'father_name',
        'mother_name',
        'biometric_id',
        'registration_number',
        'section',
        'name_en',
        'notes',
        'academic_year_id',
      ];

      const insertChunkSafe = async (items: typeof toInsert): Promise<number> => {
        if (items.length === 0) return 0;
        let payloads = items.map((x) => ({ ...x.payload }));
        for (let attempt = 0; attempt < 6; attempt++) {
          const { error } = await supabase.from('students').insert(payloads);
          if (!error) return items.length;

          const errCode = String(error.code || '');
          const errMsg = String(error.message || '').toLowerCase();
          if (errCode === '42703' || errCode === 'PGRST204' || errMsg.includes('column') || errMsg.includes('could not find')) {
            let strippedAny = false;
            for (const col of optionalColsToStripOnMissing) {
              if (errMsg.includes(col)) {
                payloads = payloads.map((p) => {
                  const copy = { ...p };
                  delete copy[col];
                  return copy;
                });
                strippedAny = true;
              }
            }
            if (!strippedAny) {
              // Strip all optional fields except core columns
              payloads = payloads.map((p) => {
                const copy = { ...p };
                for (const col of optionalColsToStripOnMissing) delete copy[col];
                return copy;
              });
            }
            continue;
          }

          // Fallback row-by-row for mixed chunk errors
          let rowSuccess = 0;
          for (let j = 0; j < payloads.length; j++) {
            const { error: singleErr } = await supabase.from('students').insert(payloads[j]);
            if (!singleErr) {
              rowSuccess += 1;
            } else {
              skippedRows.push({
                row: items[j].rowNum,
                name: items[j].name,
                class: items[j].className,
                reason: singleErr.message || 'ডাটাবেজে সেভ করা যায়নি',
              });
            }
          }
          return rowSuccess;
        }
        return 0;
      };

      let insertedCount = 0;
      const chunkSize = 100;
      for (let idx = 0; idx < toInsert.length; idx += chunkSize) {
        const chunk = toInsert.slice(idx, idx + chunkSize);
        insertedCount += await insertChunkSafe(chunk);
      }

      return res.status(200).json({
        success: true,
        insertedCount,
        createdClassesCount,
        skippedCount: skippedRows.length,
        skippedRows: skippedRows.slice(0, 200),
      });
    }

    if (action === 'admin_export_institution_students') {
      const targetInstId = String(body.institution_id || body.id || '').trim();
      const targetYearId = body.academic_year_id ? String(body.academic_year_id).trim() : 'all';
      const includeUnassigned = body.include_unassigned === true;
      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, name')
        .eq('id', targetInstId)
        .maybeSingle();
      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });

      const [classesRes, yearsRes, students] = await Promise.all([
        supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', targetInstId),
        supabase
          .from('academic_years')
          .select('id, year_name')
          .eq('institution_id', targetInstId),
        fetchAllRows<any>((from, to) => {
          let q = supabase
            .from('students')
            .select('*')
            .eq('institution_id', targetInstId);
          if (targetYearId === 'unassigned') {
            q = q.is('academic_year_id', null);
          } else if (targetYearId && targetYearId !== 'all') {
            if (includeUnassigned) {
              q = q.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
            } else {
              q = q.eq('academic_year_id', targetYearId);
            }
          }
          return q.range(from, to);
        }),
      ]);

      if (classesRes.error) throw classesRes.error;
      const clsMap = new Map<string, { name: string; sort_order: number }>();
      for (const c of classesRes.data || []) {
        clsMap.set(c.id, { name: c.class_name || '', sort_order: Number(c.sort_order ?? 9999) });
      }
      const yrMap = new Map<string, string>();
      for (const y of yearsRes.data || []) {
        yrMap.set(y.id, y.year_name || '');
      }

      const sortedStudents = [...(students || [])].sort((a, b) => {
        const ca = clsMap.get(a.class_id);
        const cb = clsMap.get(b.class_id);
        const orderDiff = (ca?.sort_order ?? 9999) - (cb?.sort_order ?? 9999);
        if (orderDiff !== 0) return orderDiff;
        const nameCmp = (ca?.name || '').localeCompare(cb?.name || '');
        if (nameCmp !== 0) return nameCmp;
        const ra = Number(a.roll ?? 999999);
        const rb = Number(b.roll ?? 999999);
        if (ra !== rb) return ra - rb;
        return String(a.student_name || '').localeCompare(String(b.student_name || ''));
      });

      const extractBioId = (s: any): string => {
        if (s?.biometric_id) return String(s.biometric_id);
        if (typeof s?.notes === 'string' && s.notes.includes('[ADM_EXTRA:')) {
          const m = s.notes.match(/\[ADM_EXTRA:(\{[^]*?\})\]/);
          if (m?.[1]) {
            try {
              const parsed = JSON.parse(m[1]);
              if (parsed?.biometric_id) return String(parsed.biometric_id);
            } catch {
              // ignore malformed tag
            }
          }
        }
        return '';
      };

      const rows = sortedStudents.map((s) => ({
        'Class': clsMap.get(s.class_id)?.name || '',
        'Roll': s.roll ?? '',
        'Student Name': s.student_name || '',
        'Guardian Name': s.guardian_name || '',
        'Phone 1': s.guardian_phone || '',
        'Phone 2': s.guardian_phone_2 || '',
        'Section': s.section || '',
        'Admission ID': s.admission_number || '',
        'Address': s.address || '',
        'Date of birth': s.date_of_birth || '',
        'English Name': s.name_en || '',
        'Registration No': s.registration_number || '',
        'Biometric ID': extractBioId(s),
        'Academic Year': yrMap.get(s.academic_year_id) || '',
      }));

      return res.status(200).json({
        success: true,
        institution_name: inst.name,
        total_count: rows.length,
        rows,
      });
    }

    if (action === 'admin_cleanup_duplicate_students') {
      const targetInstId = String(body.institution_id || body.id || '').trim();
      const targetYearId = body.academic_year_id ? String(body.academic_year_id).trim() : 'all';
      const mode = body.mode === 'delete' ? 'delete' : 'preview';

      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });

      if (mode === 'delete') {
        const allowed = await ensureManagerWriteAccess(['institution_info', 'institutions']);
        if (!allowed) {
          return res.status(403).json({ error: 'Forbidden: আপনার ডুপ্লিকেট শিক্ষার্থী মুছে ফেলার অনুমতি নেই' });
        }

        const studentIds: string[] = Array.isArray(body.student_ids)
          ? Array.from(new Set(body.student_ids.map((x: any) => String(x || '').trim()).filter(Boolean)))
          : [];
        if (studentIds.length === 0) {
          return res.status(400).json({ error: 'মুছে ফেলার জন্য অন্তত একজন শিক্ষার্থী নির্বাচন করুন' });
        }

        let deletedCount = 0;
        const batchSize = 100;
        for (let i = 0; i < studentIds.length; i += batchSize) {
          const chunk = studentIds.slice(i, i + batchSize);
          const { data: delData, error: delErr } = await supabase
            .from('students')
            .delete()
            .eq('institution_id', targetInstId)
            .in('id', chunk)
            .select('id');

          if (delErr) {
            return res.status(400).json({
              error: `কিছু শিক্ষার্থীর সাথে ফি/হাজিরার রেকর্ড থাকায় ডিলিট করা যায়নি (${delErr.message})`
            });
          }
          deletedCount += (delData || []).length;
        }

        return res.status(200).json({ success: true, deletedCount });
      }

      // Preview duplicate groups
      const [classesRes, students] = await Promise.all([
        supabase
          .from('classes')
          .select('id, class_name')
          .eq('institution_id', targetInstId),
        fetchAllRows<any>((from, to) => {
          let q = supabase
            .from('students')
            .select('id, institution_id, class_id, roll, student_name, guardian_name, guardian_phone, academic_year_id, created_at, is_active')
            .eq('institution_id', targetInstId);
          if (targetYearId === 'unassigned') {
            q = q.is('academic_year_id', null);
          } else if (targetYearId && targetYearId !== 'all') {
            q = q.eq('academic_year_id', targetYearId);
          }
          return q.range(from, to);
        }),
      ]);

      if (classesRes.error) throw classesRes.error;
      const clsNameMap = new Map<string, string>();
      for (const c of classesRes.data || []) {
        clsNameMap.set(c.id, c.class_name || '');
      }

      const normPhone = (p: any) => {
        const d = String(p ?? '')
          .replace(/[০-৯]/g, (c) => String('০১২৩৪৫৬৭৮৯'.indexOf(c)))
          .replace(/\D/g, '');
        if (!d) return '';
        return d.startsWith('880') && d.length >= 13 ? d.slice(2) : d;
      };

      const n = students.length;
      const parentIdx = Array.from({ length: n }, (_, i) => i);
      const findRoot = (x: number): number => {
        while (parentIdx[x] !== x) {
          parentIdx[x] = parentIdx[parentIdx[x]];
          x = parentIdx[x];
        }
        return x;
      };
      const union = (a: number, b: number) => {
        const ra = findRoot(a);
        const rb = findRoot(b);
        if (ra !== rb) parentIdx[rb] = ra;
      };

      const rollBuckets = new Map<string, number>();
      const namePhoneBuckets = new Map<string, number>();
      const reasonMap = new Map<number, Set<string>>();

      for (let i = 0; i < n; i++) {
        const s = students[i];
        const yrKey = s.academic_year_id || 'none';
        if (s.class_id && s.roll !== null && s.roll !== undefined) {
          const rk = `${yrKey}|${s.class_id}|roll:${s.roll}`;
          if (rollBuckets.has(rk)) {
            const prevIdx = rollBuckets.get(rk)!;
            union(prevIdx, i);
            reasonMap.set(findRoot(prevIdx), new Set([...(reasonMap.get(findRoot(prevIdx)) || []), 'একই শ্রেণি ও রোল']));
          } else {
            rollBuckets.set(rk, i);
          }
        }
        const sName = String(s.student_name || '').trim().toLowerCase();
        const sPhone = normPhone(s.guardian_phone);
        if (sName && sPhone) {
          const npk = `${yrKey}|${s.class_id || 'none'}|${sName}|${sPhone}`;
          if (namePhoneBuckets.has(npk)) {
            const prevIdx = namePhoneBuckets.get(npk)!;
            union(prevIdx, i);
            reasonMap.set(findRoot(prevIdx), new Set([...(reasonMap.get(findRoot(prevIdx)) || []), 'একই নাম ও মোবাইল']));
          } else {
            namePhoneBuckets.set(npk, i);
          }
        }
      }

      const clusters = new Map<number, any[]>();
      for (let i = 0; i < n; i++) {
        const r = findRoot(i);
        if (!clusters.has(r)) clusters.set(r, []);
        clusters.get(r)!.push(students[i]);
      }

      const dupClusters = Array.from(clusters.entries()).filter(([, members]) => members.length > 1);
      const allDupIds = dupClusters.flatMap(([, members]) => members.map((m) => m.id));

      const attCounts = new Map<string, number>();
      const feeCounts = new Map<string, number>();
      const markCounts = new Map<string, number>();

      const countLinkedInBatches = async (
        tableName: string,
        targetMap: Map<string, number>,
        filterByInst: boolean
      ) => {
        for (let i = 0; i < allDupIds.length; i += 200) {
          const chunk = allDupIds.slice(i, i + 200);
          try {
            let q = supabase.from(tableName).select('student_id').in('student_id', chunk);
            if (filterByInst) q = q.eq('institution_id', targetInstId);
            const { data: rows, error } = await q;
            if (!error && rows) {
              for (const r of rows) {
                if (r?.student_id) {
                  targetMap.set(r.student_id, (targetMap.get(r.student_id) || 0) + 1);
                }
              }
            }
          } catch {
            // ignore missing optional table
          }
        }
      };

      if (allDupIds.length > 0) {
        await Promise.all([
          countLinkedInBatches('attendance', attCounts, true),
          countLinkedInBatches('fees', feeCounts, true),
          countLinkedInBatches('exam_marks', markCounts, false),
        ]);
      }

      const groups = dupClusters.map(([rootIdx, members]) => {
        const enriched = members.map((m) => {
          const linkedAtt = attCounts.get(m.id) || 0;
          const linkedFees = feeCounts.get(m.id) || 0;
          const linkedMarks = markCounts.get(m.id) || 0;
          return {
            id: m.id,
            student_name: m.student_name || '',
            class_id: m.class_id,
            class_name: clsNameMap.get(m.class_id) || 'অজানা শ্রেণি',
            roll: m.roll,
            guardian_name: m.guardian_name || '',
            guardian_phone: m.guardian_phone || '',
            academic_year_id: m.academic_year_id,
            created_at: m.created_at,
            linked_attendance: linkedAtt,
            linked_fees: linkedFees,
            linked_marks: linkedMarks,
            linked_total: linkedAtt + linkedFees + linkedMarks,
          };
        });

        enriched.sort((a, b) => {
          if (b.linked_total !== a.linked_total) return b.linked_total - a.linked_total;
          const ca = a.created_at ? new Date(a.created_at).getTime() : 0;
          const cb = b.created_at ? new Date(b.created_at).getTime() : 0;
          if (ca !== cb) return ca - cb;
          return a.id.localeCompare(b.id);
        });

        const [keep, ...duplicates] = enriched;
        return {
          key: keep.id,
          reason: Array.from(reasonMap.get(rootIdx) || ['ডুপ্লিকেট রেকর্ড']).join(' ও '),
          keep,
          duplicates: duplicates.map((d) => ({
            ...d,
            recommended_delete: d.linked_total === 0,
          })),
        };
      });

      const safeToDeleteIds = groups.flatMap((g) =>
        g.duplicates.filter((d) => d.recommended_delete).map((d) => d.id)
      );

      return res.status(200).json({
        success: true,
        groups,
        total_groups: groups.length,
        total_extra_records: groups.reduce((acc, g) => acc + g.duplicates.length, 0),
        safe_to_delete_ids: safeToDeleteIds,
      });
    }

    if (action === 'reset_institution_password') {
      const allowed = await ensureManagerWriteAccess(['institution_info', 'api_security']);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: আপনার পাসওয়ার্ড রিসেট করার অনুমতি নেই' });
      }

      const targetInstId = String(body.institution_id || body.id || '').trim();
      const newPassword = typeof body.new_password === 'string' ? body.new_password.trim() : '';
      const allowShortPin = body.allow_short_pin === true;
      const normalizeShortAuthPassword = (raw: string) =>
        raw.length > 0 && raw.length < 6 ? `${raw}__dnra` : raw;

      if (!targetInstId) return res.status(400).json({ error: 'Institution ID is required' });
      if (allowShortPin) {
        if (!newPassword || newPassword.length < 4) {
          return res.status(400).json({ error: 'কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড/পিন দিন' });
        }
      } else if (!newPassword || newPassword.length < 6) {
        return res.status(400).json({ error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে' });
      }

      const { data: inst, error: instErr } = await supabase
        .from('institutions')
        .select('id, name, email, is_super_admin, config_json')
        .eq('id', targetInstId)
        .maybeSingle();

      if (instErr) throw instErr;
      if (!inst) return res.status(404).json({ error: 'Institution not found' });
      if (inst.is_super_admin) {
        return res.status(403).json({ error: 'Forbidden: সুপার এডমিন অ্যাকাউন্টের পাসওয়ার্ড এখান থেকে রিসেট করা যাবে না' });
      }

      let targetAuthUserId: string | null = null;
      let targetAuthEmail: string | null = inst.email || null;

      // 1. Standard root institution id === auth.users.id
      const { data: directAuth } = await supabase.auth.admin.getUserById(targetInstId);
      if (directAuth?.user?.id) {
        targetAuthUserId = directAuth.user.id;
        targetAuthEmail = directAuth.user.email || targetAuthEmail;
      }

      // 2. Fallback: lookup primary admin profile linked to this institution
      if (!targetAuthUserId) {
        const { data: adminProf } = await supabase
          .from('profiles')
          .select('id, email')
          .eq('institution_id', targetInstId)
          .in('role', ['madrasah_admin', 'admin', 'principal'])
          .limit(1)
          .maybeSingle();

        if (adminProf?.id) {
          const { data: profAuth } = await supabase.auth.admin.getUserById(adminProf.id);
          if (profAuth?.user?.id) {
            targetAuthUserId = profAuth.user.id;
            targetAuthEmail = profAuth.user.email || adminProf.email || targetAuthEmail;
          }
        }
      }

      // 3. Fallback: match by institution email if available
      if (!targetAuthUserId && inst.email) {
        const targetEmailLower = String(inst.email).trim().toLowerCase();
        const { data: listed } = await supabase.auth.admin.listUsers({ perPage: 1000 });
        const matched = (listed?.users || []).find(
          (u: any) => String(u.email || '').trim().toLowerCase() === targetEmailLower
        );
        if (matched?.id) {
          targetAuthUserId = matched.id;
          targetAuthEmail = matched.email || targetAuthEmail;
        }
      }

      if (!targetAuthUserId) {
        return res.status(404).json({
          error: 'এই প্রতিষ্ঠানের সাথে যুক্ত কোনো লগইন অ্যাকাউন্ট পাওয়া যায়নি'
        });
      }

      const authPasswordToStore =
        allowShortPin && newPassword.length < 6
          ? normalizeShortAuthPassword(newPassword)
          : newPassword;

      const { error: resetErr } = await supabase.auth.admin.updateUserById(targetAuthUserId, {
        password: authPasswordToStore,
        email_confirm: true,
      });

      if (resetErr) throw resetErr;

      // Sync institutions.config_json.user_pin cleanly (preserving all other keys)
      let currentConfig: Record<string, any> = {};
      if (inst.config_json && typeof inst.config_json === 'object' && !Array.isArray(inst.config_json)) {
        currentConfig = { ...inst.config_json };
      } else if (typeof inst.config_json === 'string') {
        try {
          const parsed = JSON.parse(inst.config_json);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            currentConfig = parsed;
          }
        } catch {
          currentConfig = {};
        }
      }

      const { error: pinSyncErr } = await supabase
        .from('institutions')
        .update({
          config_json: {
            ...currentConfig,
            user_pin: newPassword,
          },
        })
        .eq('id', targetInstId);

      if (pinSyncErr) {
        console.error('Password updated in auth.users, failed to sync config_json.user_pin:', pinSyncErr);
        return res.status(500).json({
          error: 'লগইন পাসওয়ার্ড আপডেট হয়েছে, তবে প্রদর্শিত PIN সিঙ্ক করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।',
        });
      }

      return res.status(200).json({
        success: true,
        updated_user_id: targetAuthUserId,
        email: targetAuthEmail,
        user_pin: newPassword,
      });
    }

    return res.status(404).json({ error: 'Action not found' });
  } catch (err: any) {
    console.error('Admin API error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}

async function setupInstitution(supabase, userId, body, res) {
  const { name, phone, email, institution_type, marketer_id, marketer_name, marketer_commission_rate, marketer_base_deduction } = body;
  const trimmedName = String(name).trim();
  const trimmedEmail = String(email).trim().toLowerCase();
  const trimmedPhone = String(phone).trim();

  // Safety guard: Ensure no existing institution row has this userId (never overwrite existing data)
  const { data: existingInst, error: existingCheckErr } = await supabase
    .from('institutions')
    .select('id, name, institute_code, config_json')
    .eq('id', userId)
    .maybeSingle();

  if (existingCheckErr) throw existingCheckErr;
  if (existingInst) {
    const existingCode = existingInst.institute_code || parseConfigJson(existingInst.config_json)?.institute_code || '';
    return res.status(409).json({
      error: `এই অ্যাকাউন্টের সাথে ইতিমধ্যেই একটি প্রতিষ্ঠান যুক্ত রয়েছে (${existingInst.name}${existingCode ? ' - ' + existingCode : ''})। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।`
    });
  }

  // 2. Insert (never upsert) the new institution record
  const { data: instData, error: instError } = await supabase.from('institutions').insert({
    id: userId,
    name: trimmedName,
    email: trimmedEmail,
    phone: trimmedPhone,
    institution_type: institution_type || 'madrasah',
    is_active: true,
    is_super_admin: false,
    status: 'active',
    config_json: {
      student_limit: 200,
      ...(marketer_id ? {
        marketer_id,
        marketer_name: marketer_name || '',
        ...(marketer_commission_rate !== undefined && marketer_commission_rate !== '' ? { marketer_commission_rate: Number(marketer_commission_rate) } : {}),
        ...(marketer_base_deduction !== undefined && marketer_base_deduction !== '' ? { marketer_base_deduction: Number(marketer_base_deduction) } : {})
      } : {}),
      modules: {
        attendance: true,
        exam: true,
        results: true,
        admit_card: true,
        seat_plan: true,
        exam_routine: true,
        accounting: true,
        academic_year_promotion: true,
        voice_broadcast: true,
        sms: true,
        messages: false,
        certificates: true,
        class_routine: true,
        parent_portal: false,
        backup_restore: false,
        question_bank: false,
        ai_voice_autopilot: false
      },
      result_engine: 'school',
      result_system: 'grading',
      fee_structure: 'monthly',
      ui_mode: 'madrasah'
    }
  }).select().single();

  if (instError) {
    if (instError.code === '23505') {
      return res.status(409).json({
        error: 'এই ইমেইল বা আইডি দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।'
      });
    }
    throw instError;
  }

  // 3. Create/Update the profile record for the brand-new userId
  const { error: profileError } = await supabase.from('profiles').upsert({
    id: userId,
    institution_id: userId,
    full_name: trimmedName,
    role: 'madrasah_admin',
    is_active: true
  });

  if (profileError) throw profileError;

  // 4. Send data to Google Sheets (Web App URL)
  try {
    const sheetUrl = process.env.GOOGLE_SHEETS_WEBAPP_URL;
    if (sheetUrl) {
      await fetch(sheetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'add_institution',
          id: userId,
          code: '',
          name: name.trim(),
          address: '',
          subscription_type: 'Free',
          phone: phone.trim(),
          email: email.trim(),
          type: institution_type || 'madrasah'
        }),
      });
      console.log('Successfully sent institution data to Google Sheets');
    }
  } catch (sheetError) {
    console.error('Failed to send data to Google Sheets:', sheetError);
  }

  return res.status(200).json({ 
    success: true, 
    user_id: userId,
    institution: instData
  });
}
