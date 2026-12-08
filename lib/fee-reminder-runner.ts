import https from 'node:https';
import crypto from 'node:crypto';

export type ReminderChannel = 'sms' | 'voice' | 'both';

export interface FeeReminderRunSummary {
  month: string;
  run_at: string;
  trigger: 'cron' | 'manual';
  status: 'success' | 'partial' | 'insufficient_balance' | 'no_due_students' | 'failed';
  eligible_students: number;
  sms_sent: number;
  sms_failed: number;
  sms_parts_used: number;
  voice_sent: number;
  voice_cost: number;
  message: string;
}

export interface FeeReminderScheduleConfig {
  enabled: boolean;
  day_of_month: number;
  send_time_dhaka: string;
  channel: ReminderChannel;
  min_due_amount: number;
  sms_template_text: string;
  voice_template_id?: string | null;
  last_run_month?: string | null;
  last_run_at?: string | null;
  last_run_status?: FeeReminderRunSummary['status'] | null;
  last_run_summary?: FeeReminderRunSummary | null;
}

export interface DueStudentReminderItem {
  student_id: string;
  student_name: string;
  roll: string;
  class_id: string;
  class_name: string;
  guardian_phone: string;
  total_payable: number;
  total_paid: number;
  balance_due: number;
}

export const DEFAULT_FEE_REMINDER_SMS_TEMPLATE =
  'প্রিয় অভিভাবক, {student_name} ({class}) এর {month} মাসের বকেয়া ফি {due_amount} টাকা অনুগ্রহ করে দ্রুত পরিশোধ করুন। - {institution_name}';

const AWAJ_BASE_URL = 'https://api.awajdigital.com/api';

const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function parseConfigJsonSafe(cfg: any): Record<string, any> {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try {
      return JSON.parse(cfg) || {};
    } catch {
      return {};
    }
  }
  return typeof cfg === 'object' ? { ...cfg } : {};
}

export function getDhakaNowInfo(): {
  dateStr: string;
  monthStr: string;
  dayOfMonth: number;
  isoNow: string;
} {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const parts = dateStr.split('-');
  return {
    dateStr,
    monthStr: `${parts[0]}-${parts[1]}`,
    dayOfMonth: parseInt(parts[2], 10) || 1,
    isoNow: now.toISOString(),
  };
}

function normalizeDigits(val: unknown): string {
  const bnMap: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
  };
  return String(val ?? '').replace(/[০-৯]/g, (ch) => bnMap[ch] || ch);
}

function normalizePhone01(raw: unknown): string {
  const digits = normalizeDigits(raw).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) return digits;
  if (digits.length === 13 && digits.startsWith('8801')) return digits.slice(2);
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  return '';
}

function toBnDigits(val: string | number): string {
  return String(val).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

function formatMonthBn(monthStr: string): string {
  const [y, m] = String(monthStr || '').split('-');
  const idx = parseInt(m, 10) - 1;
  if (idx >= 0 && idx < 12 && y) {
    return `${BN_MONTHS[idx]} ${toBnDigits(y)}`;
  }
  return monthStr;
}

function calculateSmsParts(text: string): number {
  const clean = (text || '').trim();
  if (!clean) return 1;
  const isUnicode = /[^\x00-\x7F]/.test(clean);
  if (isUnicode) {
    return clean.length <= 70 ? 1 : Math.ceil(clean.length / 67);
  }
  return clean.length <= 160 ? 1 : Math.ceil(clean.length / 153);
}

function renderReminderMessage(
  template: string,
  student: DueStudentReminderItem,
  monthStr: string,
  institutionName: string
): string {
  const monthLabel = formatMonthBn(monthStr);
  const dueRounded = Math.max(0, Math.round(Number(student.balance_due) || 0));
  const dueText = String(dueRounded);
  let msg = (template || DEFAULT_FEE_REMINDER_SMS_TEMPLATE).trim();

  // Support legacy bracket shortcodes as well as standard curly shortcodes
  msg = msg
    .replace(/\[name\]/gi, '{student_name}')
    .replace(/\[month\]/gi, '{month}')
    .replace(/\[amount\]/gi, '{due_amount}');

  return msg
    .replace(/\{student_name\}/gi, student.student_name || '')
    .replace(/\{class_name\}/gi, student.class_name || '')
    .replace(/\{class\}/gi, student.class_name || '')
    .replace(/\{due_amount\}/gi, dueText)
    .replace(/\{month\}/gi, monthLabel)
    .replace(/\{roll\}/gi, student.roll || '')
    .replace(/\{institution_name\}/gi, institutionName || '')
    .trim();
}

async function httpsGetText(url: string, agent: https.Agent, timeoutMs = 12000): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    try {
      const req = https.get(url, { agent }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          resolve({ ok: res.statusCode ? res.statusCode < 400 : false, text: data });
        });
      });
      req.on('error', (err) => resolve({ ok: false, text: err.message }));
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        resolve({ ok: false, text: 'Gateway Timeout' });
      });
    } catch (err: any) {
      resolve({ ok: false, text: err?.message || 'HTTPS request failed' });
    }
  });
}

async function fetchAllPaged<T = any>(
  buildQuery: (from: number, to: number) => any,
  pageSize = 1000,
  maxPages = 15
): Promise<T[]> {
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
}

/**
 * Computes unpaid students & due amounts for a single institution for `monthStr`,
 * matching SmartFeeAnalytics.tsx fee calculation rules.
 */
export async function computeDueStudentsForInstitution(
  supabase: any,
  inst: any,
  monthStr: string,
  minDueAmount: number
): Promise<DueStudentReminderItem[]> {
  const instId = inst.id;
  const instCfg = parseConfigJsonSafe(inst.config_json);
  const activeYearId = instCfg?.active_academic_year_id || null;
  const threshold = Math.max(1, Number(minDueAmount) || 0);

  const [structures, allStudents, allSettings, classesList] = await Promise.all([
    fetchAllPaged<any>((from, to) =>
      supabase
        .from('fee_structures')
        .select('id, fee_name, amount, class_id, start_date, due_date')
        .eq('institution_id', instId)
        .range(from, to)
    ),
    fetchAllPaged<any>((from, to) =>
      supabase
        .from('students')
        .select('id, student_name, class_id, academic_year_id, guardian_phone, roll, notes, is_active')
        .eq('institution_id', instId)
        .neq('is_active', false)
        .range(from, to)
    ),
    fetchAllPaged<any>((from, to) =>
      supabase
        .from('student_fee_settings')
        .select('student_id, fee_structure_id, is_enabled, custom_amount')
        .eq('institution_id', instId)
        .range(from, to)
    ),
    fetchAllPaged<any>((from, to) =>
      supabase
        .from('classes')
        .select('id, class_name')
        .eq('institution_id', instId)
        .range(from, to)
    ),
  ]);

  if (!structures || structures.length === 0 || !allStudents || allStudents.length === 0) {
    return [];
  }

  const classMap = new Map<string, string>();
  classesList.forEach((c: any) => classMap.set(c.id, c.class_name || ''));

  const settingsByStudent = new Map<string, Map<string, any>>();
  allSettings.forEach((as: any) => {
    if (!settingsByStudent.has(as.student_id)) settingsByStudent.set(as.student_id, new Map());
    settingsByStudent.get(as.student_id)!.set(as.fee_structure_id, as);
  });

  const activeStudents = activeYearId
    ? allStudents.filter((s: any) => s.academic_year_id === activeYearId || !s.academic_year_id)
    : allStudents;

  const getExpectedForStudent = (student: any): number => {
    const accMatch = typeof student.notes === 'string' ? student.notes.match(/\[ACC_START:(.*?)\]/) : null;
    const accStartDate = accMatch ? accMatch[1] : '';
    const stSettings = settingsByStudent.get(student.id);
    let totalExpectedVal = 0;

    for (const s of structures) {
      if (s.class_id !== null && s.class_id !== student.class_id) continue;
      const isExpired = s.due_date && String(s.due_date).slice(0, 7) < monthStr;
      const isNotStarted = s.start_date && String(s.start_date).slice(0, 7) > monthStr;
      const isBeforeAccStart = accStartDate && monthStr < String(accStartDate).slice(0, 7);
      if (isExpired || isNotStarted || isBeforeAccStart) continue;

      const setting = stSettings?.get(s.id);
      if (setting ? setting.is_enabled : true) {
        const amt =
          setting?.custom_amount !== undefined && setting?.custom_amount !== null
            ? Number(setting.custom_amount)
            : Number(s.amount);
        totalExpectedVal += Number.isFinite(amt) ? amt : 0;
      }
    }
    return Math.max(0, Math.round(totalExpectedVal));
  };

  // Prefer the existing get_fee_reminder_list RPC for 100% parity with SmartFeeAnalytics.tsx
  const paidByStudent = new Map<string, number>();
  let rpcSucceeded = false;

  try {
    const { data: rpcRows, error: rpcErr } = await supabase.rpc('get_fee_reminder_list', {
      p_institution_id: instId,
      p_month: monthStr,
      p_academic_year_id: null,
    });
    if (!rpcErr && Array.isArray(rpcRows)) {
      rpcSucceeded = true;
      rpcRows.forEach((r: any) => {
        if (r?.student_id) {
          paidByStudent.set(r.student_id, Number(r.total_paid) || 0);
        }
      });
    }
  } catch {
    rpcSucceeded = false;
  }

  // Fallback directly to fees table if RPC is unavailable
  if (!rpcSucceeded) {
    const feeRows = await fetchAllPaged<any>((from, to) =>
      supabase
        .from('fees')
        .select('student_id, amount_paid, discount, month')
        .eq('institution_id', instId)
        .eq('month', monthStr)
        .range(from, to)
    );
    feeRows.forEach((f: any) => {
      if (!f?.student_id) return;
      const prev = paidByStudent.get(f.student_id) || 0;
      const paidVal = (Number(f.amount_paid) || 0) + (Number(f.discount) || 0);
      paidByStudent.set(f.student_id, prev + paidVal);
    });
  }

  const dueList: DueStudentReminderItem[] = [];
  for (const st of activeStudents) {
    const expected = getExpectedForStudent(st);
    if (expected <= 0) continue;
    const paid = paidByStudent.get(st.id) || 0;
    const balanceDue = Math.max(0, Math.round(expected - paid));
    if (balanceDue < threshold) continue;

    const cleanPhone = normalizePhone01(st.guardian_phone);
    if (!cleanPhone) continue;

    dueList.push({
      student_id: st.id,
      student_name: st.student_name || '',
      roll: st.roll !== undefined && st.roll !== null ? String(st.roll) : '',
      class_id: st.class_id || '',
      class_name: classMap.get(st.class_id) || '',
      guardian_phone: cleanPhone,
      total_payable: expected,
      total_paid: Math.round(paid),
      balance_due: balanceDue,
    });
  }

  dueList.sort((a, b) => b.balance_due - a.balance_due);
  return dueList;
}

async function resolveSmsContext(supabase: any, inst: any, sysSettings: any) {
  const instCfg = parseConfigJsonSafe(inst.config_json);
  const parentId = instCfg?.parent_institution_id || null;
  let parentInst: any = null;
  if (parentId) {
    const { data } = await supabase.from('institutions').select('*').eq('id', parentId).maybeSingle();
    parentInst = data || null;
  }

  let billingInstId = inst.id;
  let smsBalance = Number(inst.sms_balance || 0);
  if (parentId && (inst.sms_balance === undefined || inst.sms_balance === null) && parentInst) {
    billingInstId = parentId;
    smsBalance = Number(parentInst.sms_balance || 0);
  }

  const mergedInst = {
    ...inst,
    reve_api_key: inst.reve_api_key || parentInst?.reve_api_key || '',
    reve_secret_key: inst.reve_secret_key || parentInst?.reve_secret_key || '',
    reve_client_id: inst.reve_client_id || parentInst?.reve_client_id || '',
    reve_caller_id: inst.reve_caller_id || parentInst?.reve_caller_id || '',
    reve_non_masking_id: inst.reve_non_masking_id || parentInst?.reve_non_masking_id || inst.reve_caller_id || '',
    sms_type: inst.sms_type || instCfg?.sms_type || parentInst?.sms_type || '',
    automas_api_key: inst.automas_api_key || parentInst?.automas_api_key || '',
    automas_masking_sender_id: inst.automas_masking_sender_id || parentInst?.automas_masking_sender_id || '',
    automas_non_masking_sender_id: inst.automas_non_masking_sender_id || parentInst?.automas_non_masking_sender_id || '',
  };

  const instReveClientId = String(mergedInst.reve_client_id || '').trim();
  const instSmsType = String(mergedInst.sms_type || '').trim().toLowerCase();
  const defaultType = sysSettings?.sms_provider_config?.default_type === 'masking' ? 'masking' : 'non_masking';

  let finalType: 'masking' | 'non_masking' = 'non_masking';
  if (instReveClientId || instSmsType === 'masking') finalType = 'masking';
  else if (instSmsType === 'non_masking') finalType = 'non_masking';
  else finalType = defaultType;

  const provider: 'reve' | 'automas' = finalType === 'masking' ? 'reve' : 'automas';

  const reveApiKey = String(mergedInst.reve_api_key || sysSettings?.reve_api_key || '').trim();
  const reveSecretKey = String(mergedInst.reve_secret_key || sysSettings?.reve_secret_key || '').trim();
  const reveSenderId = String(
    finalType === 'masking'
      ? (instReveClientId || sysSettings?.reve_client_id || sysSettings?.reve_caller_id || 'DEENORA')
      : (mergedInst.reve_non_masking_id || sysSettings?.reve_non_masking_id || sysSettings?.reve_caller_id || 'DEENORA')
  ).trim() || 'DEENORA';

  const automasApiKey = String(mergedInst.automas_api_key || sysSettings?.automas_api_key || '').trim();
  const automasSenderId = String(
    finalType === 'non_masking'
      ? (mergedInst.automas_non_masking_sender_id || sysSettings?.automas_non_masking_sender_id || mergedInst.automas_masking_sender_id || sysSettings?.automas_masking_sender_id || '')
      : (mergedInst.automas_masking_sender_id || sysSettings?.automas_masking_sender_id || mergedInst.automas_non_masking_sender_id || sysSettings?.automas_non_masking_sender_id || '')
  ).trim();

  return {
    billingInstId,
    smsBalance,
    finalType,
    provider,
    reveApiKey,
    reveSecretKey,
    reveSenderId,
    automasApiKey,
    automasSenderId,
  };
}

async function dispatchSmsForInstitution(
  supabase: any,
  inst: any,
  sysSettings: any,
  dueStudents: DueStudentReminderItem[],
  templateText: string,
  monthStr: string
): Promise<{
  status: 'success' | 'partial' | 'insufficient_balance' | 'failed';
  sent: number;
  failed: number;
  partsUsed: number;
  neededParts: number;
  availableBalance: number;
  error?: string;
}> {
  const ctx = await resolveSmsContext(supabase, inst, sysSettings);
  const prepared = dueStudents.map((st) => {
    const text = renderReminderMessage(templateText, st, monthStr, inst.name || '');
    const parts = Math.min(7, calculateSmsParts(text));
    return { student: st, phone: st.guardian_phone, text, parts };
  });

  const totalPartsNeeded = prepared.reduce((sum, item) => sum + item.parts, 0);
  if (totalPartsNeeded <= 0) {
    return { status: 'success', sent: 0, failed: 0, partsUsed: 0, neededParts: 0, availableBalance: ctx.smsBalance };
  }

  if (ctx.smsBalance < totalPartsNeeded) {
    return {
      status: 'insufficient_balance',
      sent: 0,
      failed: 0,
      partsUsed: 0,
      neededParts: totalPartsNeeded,
      availableBalance: ctx.smsBalance,
      error: `পর্যাপ্ত SMS ব্যালেন্স নেই (প্রয়োজন: ${totalPartsNeeded}, আছে: ${ctx.smsBalance})`,
    };
  }

  // Verify provider credentials before deducting balance
  if (ctx.provider === 'automas' && (!ctx.automasApiKey || !ctx.automasSenderId)) {
    return {
      status: 'failed',
      sent: 0,
      failed: prepared.length,
      partsUsed: 0,
      neededParts: totalPartsNeeded,
      availableBalance: ctx.smsBalance,
      error: 'Automas SMS গেটওয়ে কনফিগার করা নেই।',
    };
  }
  if (ctx.provider === 'reve' && (!ctx.reveApiKey || !ctx.reveSecretKey)) {
    return {
      status: 'failed',
      sent: 0,
      failed: prepared.length,
      partsUsed: 0,
      neededParts: totalPartsNeeded,
      availableBalance: ctx.smsBalance,
      error: 'REVE SMS গেটওয়ে কনফিগার করা নেই।',
    };
  }

  // Atomic conditional deduction to prevent race conditions / negative balance
  const { data: deductedRow, error: deductErr } = await supabase
    .from('institutions')
    .update({ sms_balance: ctx.smsBalance - totalPartsNeeded })
    .eq('id', ctx.billingInstId)
    .gte('sms_balance', totalPartsNeeded)
    .select('sms_balance')
    .maybeSingle();

  if (deductErr || !deductedRow) {
    return {
      status: 'insufficient_balance',
      sent: 0,
      failed: 0,
      partsUsed: 0,
      neededParts: totalPartsNeeded,
      availableBalance: ctx.smsBalance,
      error: 'SMS ব্যালেন্স যাচাই ব্যর্থ বা অপর্যাপ্ত।',
    };
  }

  const agent = new https.Agent({ keepAlive: true });
  const logsToInsert: any[] = [];
  let sentCount = 0;
  let failedCount = 0;
  let failedParts = 0;

  const sendOne = async (item: (typeof prepared)[number]) => {
    const msisdn = item.phone.startsWith('88') ? item.phone : `88${item.phone}`;
    let ok = false;
    let msgId: string | null = null;
    let errText: string | null = null;

    try {
      if (ctx.provider === 'reve') {
        const url = `https://smpp.revesms.com:7790/sendtext?apikey=${encodeURIComponent(ctx.reveApiKey)}&secretkey=${encodeURIComponent(ctx.reveSecretKey)}&callerID=${encodeURIComponent(ctx.reveSenderId)}&toUser=${encodeURIComponent(msisdn)}&messageContent=${encodeURIComponent(item.text)}&type=3`;
        const res = await httpsGetText(url, agent, 12000);
        const text = res.text.trim();
        try {
          const j = JSON.parse(text);
          if (j.Status === '0' || j.Status === 0 || j.status === '0' || j.status === 0) {
            ok = true;
            msgId = String(j.Message_ID || j.message_id || Date.now());
          } else if (j.Message_ID && j.Status !== '109' && j.Status !== '101') {
            ok = true;
            msgId = String(j.Message_ID);
          } else {
            errText = `REVE error: ${text.slice(0, 200)}`;
          }
        } catch {
          ok = res.ok && (/^\d+$/.test(text) || /success|acceptd|accepted|submitted/i.test(text));
          if (ok) msgId = text.slice(0, 100);
          else errText = `REVE error: ${text.slice(0, 200)}`;
        }
      } else {
        let sender = ctx.automasSenderId;
        if (sender.startsWith('0961')) sender = `88${sender}`;
        const isUnicode = /[^\x00-\x7F]/.test(item.text);
        const url = `https://api.automas.com.bd/smsapiv3?apikey=${encodeURIComponent(ctx.automasApiKey)}&sender=${encodeURIComponent(sender)}&msisdn=${encodeURIComponent(msisdn)}&smstext=${encodeURIComponent(item.text)}&type=${isUnicode ? 'unicode' : 'text'}${isUnicode ? '&smsformat=8' : ''}`;
        const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(10000) });
        const text = (await response.text()).trim();
        let j: any = null;
        try { j = JSON.parse(text); } catch {}
        if (j) {
          if (Array.isArray(j.response) && j.response[0] && Number(j.response[0].status) === 0) {
            ok = true;
            msgId = String(j.response[0].id || j.response[0].sid || Date.now());
          } else if (Number(j.response) === 0 || Number(j.status) === 0 || j.status === 'SUCCESS' || j.status === 'success' || [0, 200, 202].includes(Number(j.response_code))) {
            ok = true;
            msgId = String(j.id || j.message_id || Date.now());
          } else {
            errText = `Automas error: ${text.slice(0, 200)}`;
          }
        } else if (text === '0' || /success|submitted/i.test(text)) {
          ok = true;
          msgId = String(Date.now());
        } else {
          errText = `Automas error: ${text.slice(0, 200)}`;
        }
      }
    } catch (e: any) {
      ok = false;
      errText = e?.message || 'SMS gateway network error';
    }

    if (ok) {
      sentCount++;
    } else {
      failedCount++;
      failedParts += item.parts;
    }

    logsToInsert.push({
      institution_id: inst.id,
      recipient: item.phone,
      message: item.text.slice(0, 2000),
      parts: item.parts,
      status: ok ? 'sent' : 'failed',
      sms_type: ctx.finalType,
      provider: ctx.provider,
      provider_message_id: msgId,
      provider_error: errText ? errText.slice(0, 400) : null,
    });
  };

  // Dispatch in parallel chunks of 20
  const chunkSize = 20;
  for (let i = 0; i < prepared.length; i += chunkSize) {
    const chunk = prepared.slice(i, i + chunkSize);
    await Promise.all(chunk.map(sendOne));
  }

  // Refund failed SMS parts immediately
  if (failedParts > 0) {
    try {
      const { data: latestInst } = await supabase
        .from('institutions')
        .select('sms_balance')
        .eq('id', ctx.billingInstId)
        .maybeSingle();
      if (latestInst) {
        await supabase
          .from('institutions')
          .update({ sms_balance: (Number(latestInst.sms_balance) || 0) + failedParts })
          .eq('id', ctx.billingInstId);
      }
    } catch (refErr) {
      console.warn('[FeeReminderRunner] Failed SMS part refund warning:', refErr);
    }
  }

  // Persist logs in batches of 100
  for (let i = 0; i < logsToInsert.length; i += 100) {
    try {
      await supabase.from('sms_logs').insert(logsToInsert.slice(i, i + 100));
    } catch (logErr) {
      console.warn('[FeeReminderRunner] sms_logs insert warning:', logErr);
    }
  }

  const partsUsed = Math.max(0, totalPartsNeeded - failedParts);
  const status = sentCount === 0 ? 'failed' : failedCount > 0 ? 'partial' : 'success';
  return {
    status,
    sent: sentCount,
    failed: failedCount,
    partsUsed,
    neededParts: totalPartsNeeded,
    availableBalance: ctx.smsBalance,
  };
}

async function dispatchAwajVoiceForInstitution(
  supabase: any,
  inst: any,
  sysSettings: any,
  dueStudents: DueStudentReminderItem[],
  voiceTemplateId?: string | null
): Promise<{
  status: 'success' | 'insufficient_balance' | 'failed';
  sent: number;
  cost: number;
  neededCost: number;
  availableBalance: number;
  error?: string;
}> {
  const awajToken = (process.env.AWAJ_API_TOKEN || '').trim();
  const availableBalance = Number(inst.balance || 0);
  const voiceRate = Number(inst.voice_rate || sysSettings?.voice_rate || 0.45);
  const uniquePhones = Array.from(new Set(dueStudents.map((s) => s.guardian_phone).filter(Boolean)));

  if (uniquePhones.length === 0) {
    return { status: 'success', sent: 0, cost: 0, neededCost: 0, availableBalance };
  }

  const estimatedCost = Number((uniquePhones.length * voiceRate).toFixed(2));
  if (availableBalance < estimatedCost) {
    return {
      status: 'insufficient_balance',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: `পর্যাপ্ত ভয়েস ব্যালেন্স নেই (প্রয়োজন: ৳${estimatedCost}, আছে: ৳${availableBalance.toFixed(2)})`,
    };
  }

  if (!awajToken) {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: 'AWAJ_API_TOKEN কনফিগার করা নেই।',
    };
  }

  if (!voiceTemplateId) {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: 'কোনো ভয়েস টেমপ্লেট নির্বাচিত নেই।',
    };
  }

  // Strictly verify the voice template belongs to this institution (or its parent)
  const instCfg = parseConfigJsonSafe(inst.config_json);
  const allowedInstIds = [inst.id, instCfg?.parent_institution_id].filter(Boolean);
  const { data: voiceTpl } = await supabase
    .from('voice_templates')
    .select('id, title, provider_voice_name, file_url, admin_status, provider_status, institution_id')
    .eq('id', voiceTemplateId)
    .in('institution_id', allowedInstIds)
    .maybeSingle();

  if (!voiceTpl) {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: 'নির্বাচিত ভয়েস টেমপ্লেট পাওয়া যায়নি।',
    };
  }

  const tplStatus = String(voiceTpl.admin_status || voiceTpl.provider_status || 'approved').toLowerCase();
  if (tplStatus === 'rejected' || tplStatus === 'pending') {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: 'নির্বাচিত ভয়েস টেমপ্লেটটি এখনও অনুমোদিত নয়।',
    };
  }

  let senderNum = String(inst.voice_sender_id || '09610993084').trim();
  const sDigits = senderNum.replace(/\D/g, '');
  if (sDigits.length === 11 && sDigits.startsWith('01')) senderNum = `88${sDigits}`;
  else if (sDigits.length === 13 && sDigits.startsWith('8801')) senderNum = sDigits;
  else if (sDigits.length === 10 && sDigits.startsWith('1')) senderNum = `880${sDigits}`;

  const requestId = crypto.randomUUID();
  const voiceKey = voiceTpl.provider_voice_name || voiceTpl.title;
  const headers = {
    Authorization: `Bearer ${awajToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  let awajOk = false;
  let awajData: any = {};

  try {
    const stdRes = await fetch(`${AWAJ_BASE_URL}/broadcasts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        request_id: requestId,
        sender: senderNum,
        phone_numbers: uniquePhones,
        voice: voiceKey,
      }),
      signal: AbortSignal.timeout(12000),
    });
    awajData = await stdRes.json().catch(() => ({}));
    awajOk = stdRes.ok;

    if (!awajOk && voiceTpl.file_url && String(voiceTpl.file_url).startsWith('https://')) {
      const directRes = await fetch(`${AWAJ_BASE_URL}/broadcasts/direct`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          request_id: requestId,
          sender: senderNum,
          phone_numbers: uniquePhones,
          voices: [voiceTpl.file_url],
          metadata: { voice_key: voiceKey, source: 'auto_fee_reminder' },
        }),
        signal: AbortSignal.timeout(12000),
      });
      awajData = await directRes.json().catch(() => ({}));
      awajOk = directRes.ok;
    }
  } catch (err: any) {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: err?.message || 'Awaj API request failed',
    };
  }

  if (!awajOk) {
    return {
      status: 'failed',
      sent: 0,
      cost: 0,
      neededCost: estimatedCost,
      availableBalance,
      error: awajData?.message || awajData?.error || 'Awaj ভয়েস ব্রডকাস্ট ব্যর্থ হয়েছে।',
    };
  }

  const campaignId = String(
    awajData?.broadcast?.id ||
      awajData?.campaign_id ||
      awajData?.id ||
      awajData?.data?.id ||
      requestId
  );

  // Deduct balance via deduct_balance RPC (matching api/awaj.ts), with atomic fallback
  const { error: rpcErr } = await supabase.rpc('deduct_balance', {
    p_institution_id: inst.id,
    p_amount: estimatedCost,
  });
  if (rpcErr) {
    const newBal = Math.max(0, Number((availableBalance - estimatedCost).toFixed(2)));
    await supabase
      .from('institutions')
      .update({ balance: newBal })
      .eq('id', inst.id)
      .gte('balance', estimatedCost);
  }

  // Record in voice_broadcasts history table
  try {
    await supabase.from('voice_broadcasts').insert({
      institution_id: inst.id,
      voice_template_id: voiceTpl.id,
      total_numbers: uniquePhones.length,
      estimated_cost: estimatedCost,
      status: 'pending',
      provider_campaign_id: campaignId,
      target_type: 'auto_fee_reminder',
    });
  } catch (logErr) {
    console.warn('[FeeReminderRunner] voice_broadcasts insert warning:', logErr);
  }

  return {
    status: 'success',
    sent: uniquePhones.length,
    cost: estimatedCost,
    neededCost: estimatedCost,
    availableBalance,
  };
}

export async function runFeeReminderForInstitution(
  supabase: any,
  inst: any,
  sysSettings: any,
  options: {
    trigger: 'cron' | 'manual';
    force?: boolean;
    dryRun?: boolean;
    monthOverride?: string;
  }
) {
  const dhaka = getDhakaNowInfo();
  const targetMonth = options.monthOverride || dhaka.monthStr;
  const instCfg = parseConfigJsonSafe(inst.config_json);
  const rawSched = (instCfg.fee_reminder_schedule || {}) as Partial<FeeReminderScheduleConfig>;

  const schedule: FeeReminderScheduleConfig = {
    enabled: Boolean(rawSched.enabled),
    day_of_month: Math.min(28, Math.max(1, Math.floor(Number(rawSched.day_of_month) || 10))),
    send_time_dhaka: String(rawSched.send_time_dhaka || '10:00'),
    channel: (['sms', 'voice', 'both'].includes(String(rawSched.channel))
      ? rawSched.channel
      : 'sms') as ReminderChannel,
    min_due_amount: Math.max(0, Number(rawSched.min_due_amount ?? 100) || 0),
    sms_template_text: String(rawSched.sms_template_text || DEFAULT_FEE_REMINDER_SMS_TEMPLATE),
    voice_template_id: rawSched.voice_template_id || null,
    last_run_month: rawSched.last_run_month || null,
    last_run_at: rawSched.last_run_at || null,
    last_run_status: rawSched.last_run_status || null,
    last_run_summary: rawSched.last_run_summary || null,
  };

  if (options.trigger === 'cron' && !options.force) {
    if (!schedule.enabled) {
      return { institutionId: inst.id, skipped: true, reason: 'disabled' };
    }
    if (schedule.day_of_month !== dhaka.dayOfMonth) {
      return { institutionId: inst.id, skipped: true, reason: 'day_mismatch' };
    }
    if (schedule.last_run_month === targetMonth) {
      return { institutionId: inst.id, skipped: true, reason: 'already_ran_this_month' };
    }
  }

  const dueStudents = await computeDueStudentsForInstitution(
    supabase,
    inst,
    targetMonth,
    schedule.min_due_amount
  );

  // Dry-run preview returns exact counts and required balance without sending or mutating state
  if (options.dryRun) {
    const smsCtx = await resolveSmsContext(supabase, inst, sysSettings);
    const totalSmsPartsNeeded = dueStudents.reduce((sum, st) => {
      const msg = renderReminderMessage(schedule.sms_template_text, st, targetMonth, inst.name || '');
      return sum + Math.min(7, calculateSmsParts(msg));
    }, 0);
    const uniquePhonesCount = new Set(dueStudents.map((s) => s.guardian_phone)).size;
    const voiceRate = Number(inst.voice_rate || sysSettings?.voice_rate || 0.45);
    const estimatedVoiceCost = Number((uniquePhonesCount * voiceRate).toFixed(2));

    return {
      institutionId: inst.id,
      institutionName: inst.name,
      dryRun: true,
      month: targetMonth,
      eligibleStudents: dueStudents.length,
      uniquePhones: uniquePhonesCount,
      smsPartsNeeded: totalSmsPartsNeeded,
      smsBalanceAvailable: smsCtx.smsBalance,
      hasEnoughSmsBalance: smsCtx.smsBalance >= totalSmsPartsNeeded,
      estimatedVoiceCost,
      voiceBalanceAvailable: Number(inst.balance || 0),
      hasEnoughVoiceBalance: Number(inst.balance || 0) >= estimatedVoiceCost,
      sampleStudents: dueStudents.slice(0, 5).map((s) => ({
        student_name: s.student_name,
        class_name: s.class_name,
        balance_due: s.balance_due,
      })),
    };
  }

  let smsRes: Awaited<ReturnType<typeof dispatchSmsForInstitution>> | null = null;
  let voiceRes: Awaited<ReturnType<typeof dispatchAwajVoiceForInstitution>> | null = null;

  if (dueStudents.length === 0) {
    const summary: FeeReminderRunSummary = {
      month: targetMonth,
      run_at: dhaka.isoNow,
      trigger: options.trigger,
      status: 'no_due_students',
      eligible_students: 0,
      sms_sent: 0,
      sms_failed: 0,
      sms_parts_used: 0,
      voice_sent: 0,
      voice_cost: 0,
      message: `${formatMonthBn(targetMonth)} মাসে ন্যূনতম ৳${toBnDigits(schedule.min_due_amount)} বকেয়া আছে এমন কোনো শিক্ষার্থী পাওয়া যায়নি।`,
    };
    const nextSchedule: FeeReminderScheduleConfig = {
      ...schedule,
      last_run_month: options.trigger === 'cron' ? targetMonth : schedule.last_run_month,
      last_run_at: dhaka.isoNow,
      last_run_status: summary.status,
      last_run_summary: summary,
    };
    await supabase
      .from('institutions')
      .update({ config_json: { ...instCfg, fee_reminder_schedule: nextSchedule } })
      .eq('id', inst.id);

    return { institutionId: inst.id, institutionName: inst.name, skipped: false, summary, schedule: nextSchedule };
  }

  if (schedule.channel === 'sms' || schedule.channel === 'both') {
    smsRes = await dispatchSmsForInstitution(
      supabase,
      inst,
      sysSettings,
      dueStudents,
      schedule.sms_template_text,
      targetMonth
    );
  }

  if (schedule.channel === 'voice' || schedule.channel === 'both') {
    voiceRes = await dispatchAwajVoiceForInstitution(
      supabase,
      inst,
      sysSettings,
      dueStudents,
      schedule.voice_template_id
    );
  }

  const smsSent = smsRes?.sent || 0;
  const smsFailed = smsRes?.failed || 0;
  const smsPartsUsed = smsRes?.partsUsed || 0;
  const voiceSent = voiceRes?.sent || 0;
  const voiceCost = voiceRes?.cost || 0;

  const anyInsufficient =
    smsRes?.status === 'insufficient_balance' || voiceRes?.status === 'insufficient_balance';
  const anySucceeded = smsSent > 0 || voiceSent > 0;
  const anyFailed =
    smsRes?.status === 'failed' ||
    smsRes?.status === 'partial' ||
    voiceRes?.status === 'failed';

  let overallStatus: FeeReminderRunSummary['status'] = 'success';
  if (!anySucceeded && anyInsufficient) overallStatus = 'insufficient_balance';
  else if (!anySucceeded && anyFailed) overallStatus = 'failed';
  else if (anySucceeded && (anyInsufficient || anyFailed)) overallStatus = 'partial';

  const msgParts: string[] = [];
  if (smsRes) {
    if (smsRes.status === 'insufficient_balance') {
      msgParts.push(`SMS ব্যালেন্স কম (প্রয়োজন ${toBnDigits(smsRes.neededParts)}, আছে ${toBnDigits(smsRes.availableBalance)})`);
    } else if (smsRes.error) {
      msgParts.push(smsRes.error);
    } else {
      msgParts.push(`SMS সফল: ${toBnDigits(smsSent)} জন${smsFailed > 0 ? `, ব্যর্থ: ${toBnDigits(smsFailed)}` : ''}`);
    }
  }
  if (voiceRes) {
    if (voiceRes.status === 'insufficient_balance') {
      msgParts.push(`ভয়েস ব্যালেন্স কম (প্রয়োজন ৳${toBnDigits(voiceRes.neededCost)}, আছে ৳${toBnDigits(voiceRes.availableBalance.toFixed(0))})`);
    } else if (voiceRes.error) {
      msgParts.push(voiceRes.error);
    } else {
      msgParts.push(`ভয়েস কল: ${toBnDigits(voiceSent)} জন (৳${toBnDigits(voiceCost)})`);
    }
  }

  const summary: FeeReminderRunSummary = {
    month: targetMonth,
    run_at: dhaka.isoNow,
    trigger: options.trigger,
    status: overallStatus,
    eligible_students: dueStudents.length,
    sms_sent: smsSent,
    sms_failed: smsFailed,
    sms_parts_used: smsPartsUsed,
    voice_sent: voiceSent,
    voice_cost: voiceCost,
    message: msgParts.join(' • ') || 'রিমাইন্ডার সম্পন্ন হয়েছে।',
  };

  // Mark last_run_month when actually sent (or cron executed without insufficient balance)
  const shouldMarkMonthRan = anySucceeded;
  const nextSchedule: FeeReminderScheduleConfig = {
    ...schedule,
    last_run_month: shouldMarkMonthRan ? targetMonth : schedule.last_run_month,
    last_run_at: dhaka.isoNow,
    last_run_status: overallStatus,
    last_run_summary: summary,
  };

  await supabase
    .from('institutions')
    .update({ config_json: { ...instCfg, fee_reminder_schedule: nextSchedule } })
    .eq('id', inst.id);

  return {
    institutionId: inst.id,
    institutionName: inst.name,
    skipped: false,
    summary,
    schedule: nextSchedule,
  };
}
