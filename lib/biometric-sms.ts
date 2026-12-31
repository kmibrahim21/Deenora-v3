import https from 'node:https';

export interface SmsProviderResult {
  success: boolean;
  provider: 'reve' | 'automas' | 'none';
  recipient: string;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface BiometricSmsItem {
  studentId: string;
  studentName: string;
  roll?: string | number | null;
  className?: string | null;
  guardianPhone?: string | null;
  status: 'present' | 'late' | 'checkout';
  time: string;
  date: string;
}

export interface BiometricSmsDispatchResult {
  attempted: number;
  sent: number;
  failed: number;
  skippedReason?: string;
}

const SYSTEM_SETTINGS_ID = '00000000-0000-0000-0000-000000000001';
const GATEWAY_TIMEOUT_MS = 7000;
const CHUNK_SIZE = 25;

const keepAliveAgent = new https.Agent({ keepAlive: true });

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

export function normalizeDigits(val: unknown): string {
  return String(val ?? '').replace(/[০-৯]/g, (ch) => BN_TO_EN_DIGITS[ch] || ch);
}

export function normalizePhone(phone?: string | null | number): string | null {
  if (phone === null || phone === undefined) return null;
  let p = normalizeDigits(phone).replace(/\D/g, '');
  if (!p) return null;
  if (p.length === 13 && p.startsWith('8801')) return p;
  if (p.startsWith('01') && p.length === 11) return `88${p}`;
  if (p.startsWith('1') && p.length === 10) return `880${p}`;
  if (p.startsWith('8801') && p.length >= 13) return p.slice(0, 13);
  return null;
}

export function calculateSmsParts(message: string): { parts: number; length: number; isUnicode: boolean } {
  const normalized = (message || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const isUnicode = /[^\x00-\x7F]/.test(normalized);
  const length = normalized.length;

  if (length === 0) {
    return { parts: 0, length: 0, isUnicode };
  }

  let parts = 1;
  if (isUnicode) {
    if (length > 70) {
      parts = Math.ceil(length / 67);
    }
  } else {
    if (length > 160) {
      parts = Math.ceil(length / 153);
    }
  }

  return { parts, length, isUnicode };
}

export function renderAttendanceSmsText(params: {
  status: 'present' | 'late' | 'checkout';
  templates?: Record<string, any>;
  studentName?: string | null;
  roll?: string | number | null;
  className?: string | null;
  time?: string | null;
  date?: string | null;
  institutionName?: string | null;
}): string {
  const {
    status,
    templates = {},
    studentName,
    roll,
    className,
    time,
    date,
    institutionName,
  } = params;

  const defaultPresent = '{institution_name}\n{student_name} (রোল:{roll}) আজ {time}-এ উপস্থিত।';
  const defaultLate = '{institution_name}\n{student_name} (রোল:{roll}) আজ {time}-এ দেরিতে উপস্থিত।';
  const defaultCheckout = '{institution_name}\n{student_name} (রোল:{roll}) আজ {time}-এ ছুটি নিয়ে বের হয়েছে।';

  const configuredTemplate =
    status === 'checkout'
      ? (templates?.attendance_checkout || '')
      : status === 'late'
      ? (templates?.attendance_late || templates?.attendance_present || '')
      : (templates?.attendance_present || '');

  const fallbackTemplate =
    status === 'checkout'
      ? defaultCheckout
      : status === 'late'
      ? defaultLate
      : defaultPresent;

  const template = String(configuredTemplate || '').trim() || fallbackTemplate;

  const safeRoll =
    roll !== null && roll !== undefined && String(roll).trim() !== '' ? String(roll).trim() : '-';

  const replacements: Record<string, string> = {
    '{institution_name}': (institutionName || '').trim() || 'প্রতিষ্ঠান',
    '{student_name}': (studentName || '').trim() || 'শিক্ষার্থী',
    '{class}': (className || '').trim() || '-',
    '{class_name}': (className || '').trim() || '-',
    '{roll}': safeRoll,
    '{time}': (time || '').trim() || '08:30',
    '{date}': (date || '').trim() || new Date(Date.now() + 6 * 3600 * 1000).toISOString().substring(0, 10),
  };

  let rendered = template;
  for (const [token, value] of Object.entries(replacements)) {
    const regex = new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    rendered = rendered.replace(regex, value);
  }

  return rendered.trim();
}

function parseConfigJsonSafe(cfg: any): Record<string, any> {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try {
      const parsed = JSON.parse(cfg);
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof cfg === 'object' ? cfg : {};
}

async function httpsGet(url: string, timeoutMs = GATEWAY_TIMEOUT_MS): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    try {
      const req = https.get(url, { agent: keepAliveAgent }, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ ok: res.statusCode ? res.statusCode < 400 : false, text: data });
        });
      });

      req.on('error', (err) => {
        resolve({ ok: false, text: err.message });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy();
        resolve({ ok: false, text: 'Gateway Timeout' });
      });
    } catch (err: any) {
      resolve({ ok: false, text: err?.message || 'Gateway Error' });
    }
  });
}

const AUTOMAS_ERROR_MAP: Record<number | string, string> = {
  0: 'Success',
  101: 'বার্তা অনেক লম্বা (Invalid Message Length)',
  102: 'Sender ID অনুমোদিত নয় (Invalid / Unapproved Sender ID)',
  103: 'Automas Authentication পয়েন্টে ত্রুটি',
  104: 'ব্যবহারকারী অকার্যকর (Invalid User)',
  105: 'মোবাইল নম্বরটি সঠিক নয় (Invalid MSISDN)',
  106: 'Automas API Key সঠিক নয় (Incorrect API Key)',
  107: 'Automas অ্যাকাউন্ট সাময়িকভাবে স্থগিত',
  110: 'গ্রাহকের সিমে DND সার্ভিস অন করা আছে (Do Not Disturb)',
  111: 'বার্তায় নিষিদ্ধ শব্দ (Spam Word) পাওয়া গেছে',
  1000: 'Automas গেটওয়েতে পর্যাপ্ত এসএমএস ব্যালেন্স নেই (Insufficient Balance)',
};

function parseAutomasResponse(parsedJson: any, resText: string) {
  let isSuccess = false;
  let msgId: string | undefined = undefined;
  let errorMsg: string | undefined = undefined;

  if (parsedJson) {
    if (Array.isArray(parsedJson.response) && parsedJson.response.length > 0) {
      const first = parsedJson.response[0];
      const st = first.status !== undefined ? Number(first.status) : undefined;
      if (st === 0) {
        isSuccess = true;
        msgId = String(first.id || first.sid || first.cid || Date.now());
      } else if (st !== undefined) {
        errorMsg = AUTOMAS_ERROR_MAP[st] || `Automas Error Code ${st}`;
      }
    } else if (
      parsedJson.response !== undefined &&
      (typeof parsedJson.response === 'number' || typeof parsedJson.response === 'string')
    ) {
      const respVal = parsedJson.response;
      const numCode = Number(respVal);
      if (!isNaN(numCode)) {
        if (numCode === 0) {
          isSuccess = true;
          msgId = String(Date.now());
        } else {
          errorMsg = AUTOMAS_ERROR_MAP[numCode] || `Automas Error Code ${numCode}`;
        }
      } else if (
        String(respVal).toLowerCase().includes('success') ||
        String(respVal).toLowerCase().includes('submitted')
      ) {
        isSuccess = true;
        msgId = String(Date.now());
      } else {
        errorMsg = String(respVal);
      }
    } else if (parsedJson.status !== undefined) {
      const st = Number(parsedJson.status);
      if (st === 0 || parsedJson.status === 'SUCCESS' || parsedJson.status === 'success') {
        isSuccess = true;
        msgId = String(parsedJson.id || parsedJson.sid || Date.now());
      } else if (!isNaN(st)) {
        errorMsg = AUTOMAS_ERROR_MAP[st] || `Automas Error Code ${st}`;
      }
    } else if (parsedJson.response_code !== undefined) {
      const rc = Number(parsedJson.response_code);
      if (rc === 202 || rc === 200 || rc === 0) {
        isSuccess = true;
        msgId = String(parsedJson.message_id || parsedJson.messageId || Date.now());
      } else {
        errorMsg = AUTOMAS_ERROR_MAP[rc] || parsedJson.error_message || `Automas Error Code ${rc}`;
      }
    }
  }

  if (!isSuccess && !errorMsg && resText) {
    const numCode = Number(resText.trim());
    if (!isNaN(numCode)) {
      if (numCode === 0) {
        isSuccess = true;
        msgId = String(Date.now());
      } else {
        errorMsg = AUTOMAS_ERROR_MAP[numCode] || `Automas Error Code ${numCode}`;
      }
    } else if (resText.toLowerCase().includes('success') || resText.toLowerCase().includes('submitted')) {
      isSuccess = true;
      msgId = String(Date.now());
    } else {
      errorMsg = resText;
    }
  }

  return { isSuccess, msgId, errorMsg };
}

async function deductSmsBalanceSafely(
  supabase: any,
  billingInstId: string,
  partsNeeded: number,
  studentIdsForRpc: string[],
  sampleText: string
): Promise<{ ok: boolean; reason?: string }> {
  // Prefer existing atomic RPC first
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('send_bulk_sms_rpc', {
      p_institution_id: billingInstId,
      p_student_ids: studentIdsForRpc,
      p_message: sampleText,
    });

    if (!rpcError && rpcData?.success !== false) {
      return { ok: true };
    }
    if (rpcData?.success === false && String(rpcData?.error || '').toLowerCase().includes('balance')) {
      return { ok: false, reason: 'Insufficient SMS balance' };
    }
  } catch (err) {
    console.warn('[Biometric SMS] send_bulk_sms_rpc fallback to conditional update:', err);
  }

  // Fallback: atomic optimistic compare-and-set update on institutions.sms_balance
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: instRow, error: fetchErr } = await supabase
      .from('institutions')
      .select('sms_balance')
      .eq('id', billingInstId)
      .maybeSingle();

    if (fetchErr || !instRow) {
      return { ok: false, reason: 'Billing institution not found' };
    }

    const currentBal = Number(instRow.sms_balance ?? 0);
    if (currentBal < partsNeeded) {
      return { ok: false, reason: 'Insufficient SMS balance' };
    }

    let updateQuery = supabase
      .from('institutions')
      .update({ sms_balance: currentBal - partsNeeded })
      .eq('id', billingInstId);

    updateQuery =
      instRow.sms_balance === null
        ? updateQuery.is('sms_balance', null)
        : updateQuery.eq('sms_balance', instRow.sms_balance);

    const { data: updatedRow, error: updErr } = await updateQuery.select('sms_balance').maybeSingle();
    if (!updErr && updatedRow) {
      return { ok: true };
    }
  }

  return { ok: false, reason: 'Concurrent SMS balance deduction conflict' };
}

async function refundSmsBalanceSafely(supabase: any, billingInstId: string, refundParts: number): Promise<void> {
  if (!billingInstId || refundParts <= 0) return;

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: instRow, error: fetchErr } = await supabase
      .from('institutions')
      .select('sms_balance')
      .eq('id', billingInstId)
      .maybeSingle();

    if (fetchErr || !instRow) return;

    const currentBal = Number(instRow.sms_balance ?? 0);
    let updateQuery = supabase
      .from('institutions')
      .update({ sms_balance: currentBal + refundParts })
      .eq('id', billingInstId);

    updateQuery =
      instRow.sms_balance === null
        ? updateQuery.is('sms_balance', null)
        : updateQuery.eq('sms_balance', instRow.sms_balance);

    const { data: updatedRow, error: updErr } = await updateQuery.select('sms_balance').maybeSingle();
    if (!updErr && updatedRow) return;
  }
}

export async function dispatchBiometricAttendanceSms(params: {
  supabase: any;
  institutionId: string;
  items: BiometricSmsItem[];
}): Promise<BiometricSmsDispatchResult> {
  const { supabase, institutionId, items } = params;
  if (!supabase || !institutionId || !Array.isArray(items) || items.length === 0) {
    return { attempted: 0, sent: 0, failed: 0 };
  }

  try {
    // 1. Fetch system_settings and institution once per batch
    const [{ data: sysData }, { data: instData }] = await Promise.all([
      supabase.from('system_settings').select('*').eq('id', SYSTEM_SETTINGS_ID).maybeSingle(),
      supabase.from('institutions').select('*').eq('id', institutionId).maybeSingle(),
    ]);

    if (!instData) {
      console.warn('[Biometric SMS] Institution not found:', institutionId);
      return { attempted: 0, sent: 0, failed: 0, skippedReason: 'Institution not found' };
    }

    const instCfg = parseConfigJsonSafe(instData.config_json);
    const parentInstId = instCfg?.parent_institution_id ? String(instCfg.parent_institution_id).trim() : null;

    let parentInstData: any = null;
    if (parentInstId) {
      const { data: pData } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', parentInstId)
        .maybeSingle();
      parentInstData = pData || null;
    }

    // 2. Exact parent-branch credential inheritance (matching api/sms.ts)
    const resolvedInst: any = parentInstData
      ? {
          ...instData,
          reve_api_key: instData.reve_api_key || parentInstData.reve_api_key,
          reve_secret_key: instData.reve_secret_key || parentInstData.reve_secret_key,
          reve_client_id: instData.reve_client_id || parentInstData.reve_client_id,
          reve_caller_id: instData.reve_caller_id || parentInstData.reve_caller_id,
          reve_non_masking_id: instData.reve_non_masking_id || parentInstData.reve_non_masking_id,
          sms_type: instData.sms_type || parentInstData.sms_type,
          automas_api_key: instData.automas_api_key || parentInstData.automas_api_key,
          automas_masking_sender_id:
            instData.automas_masking_sender_id || parentInstData.automas_masking_sender_id,
          automas_non_masking_sender_id:
            instData.automas_non_masking_sender_id || parentInstData.automas_non_masking_sender_id,
        }
      : { ...instData };

    const sysSettings = {
      reve_api_key: (sysData?.reve_api_key || process.env.REVE_API_KEY || '').trim(),
      reve_secret_key: (sysData?.reve_secret_key || process.env.REVE_SECRET_KEY || '').trim(),
      reve_caller_id: (sysData?.reve_caller_id || process.env.REVE_CALLER_ID || '1234').trim(),
      reve_client_id: (sysData?.reve_client_id ?? process.env.REVE_CLIENT_ID ?? 'DEENORA').trim(),
      reve_non_masking_id: (sysData?.reve_non_masking_id || sysData?.reve_caller_id || '').trim(),
      automas_api_key: (sysData?.automas_api_key || process.env.AUTOMAS_API_KEY || '').trim(),
      automas_masking_sender_id: (sysData?.automas_masking_sender_id || '').trim(),
      automas_non_masking_sender_id: (
        sysData?.automas_non_masking_sender_id ||
        process.env.AUTOMAS_NON_MASKING_SENDER_ID ||
        ''
      ).trim(),
      sms_provider_config: sysData?.sms_provider_config || {},
    };

    // 3. Exact Masking vs Non-Masking Routing (identical to api/sms.ts)
    const instReveClientId = String(resolvedInst.reve_client_id || '').trim();
    const instSmsType = String(resolvedInst.sms_type || instCfg?.sms_type || '')
      .trim()
      .toLowerCase();
    const isInstitutionMasking = Boolean(instReveClientId) || instSmsType === 'masking';
    const isInstitutionNonMasking = !instReveClientId && instSmsType === 'non_masking';

    let finalType: 'masking' | 'non_masking' = 'non_masking';
    if (isInstitutionMasking) {
      finalType = 'masking';
    } else if (isInstitutionNonMasking) {
      finalType = 'non_masking';
    } else {
      finalType = sysSettings.sms_provider_config?.default_type === 'masking' ? 'masking' : 'non_masking';
    }

    const activeProvider: 'reve' | 'automas' = finalType === 'masking' ? 'reve' : 'automas';

    // 4. Render messages, normalize phones & compute SMS parts
    const templates = instCfg?.features?.sms_templates || {};
    const instName = instData.name || 'প্রতিষ্ঠান';

    interface PreparedSmsEntry {
      item: BiometricSmsItem;
      rawPhone: string;
      normPhone: string | null;
      text: string;
      parts: number;
    }

    const prepared: PreparedSmsEntry[] = [];
    for (const item of items) {
      const rawPhone = String(item.guardianPhone || '').trim();
      if (!rawPhone) continue;

      const text = renderAttendanceSmsText({
        status: item.status,
        templates,
        studentName: item.studentName,
        roll: item.roll,
        className: item.className,
        time: item.time,
        date: item.date,
        institutionName: instName,
      });

      const { parts } = calculateSmsParts(text);
      const safeParts = Math.max(1, parts);
      const normPhone = normalizePhone(rawPhone);

      prepared.push({
        item,
        rawPhone,
        normPhone,
        text,
        parts: safeParts,
      });
    }

    const invalidEntries = prepared.filter((e) => !e.normPhone);
    const validEntries = prepared.filter((e) => Boolean(e.normPhone));

    if (validEntries.length === 0) {
      if (invalidEntries.length > 0) {
        await supabase.from('sms_logs').insert(
          invalidEntries.map((e) => ({
            institution_id: institutionId,
            recipient: e.rawPhone.slice(0, 50),
            message: e.text.slice(0, 2000),
            parts: e.parts,
            status: 'failed',
            sms_type: finalType,
            provider: 'none',
            provider_message_id: null,
            provider_error: 'Invalid phone number',
          }))
        );
      }
      return { attempted: prepared.length, sent: 0, failed: invalidEntries.length };
    }

    // 5. Branch-aware Billing & sms_balance Check + Pre-deduction
    const hasOwnBranchBalance =
      Boolean(parentInstData) &&
      instData.sms_balance !== undefined &&
      instData.sms_balance !== null &&
      !Number.isNaN(Number(instData.sms_balance));

    const billingInstId =
      parentInstId && !hasOwnBranchBalance && parentInstData ? parentInstId : institutionId;
    const currentBalance = Number(
      (billingInstId === institutionId ? instData.sms_balance : parentInstData?.sms_balance) ?? 0
    );

    const totalPartsNeeded = validEntries.reduce((sum, e) => sum + e.parts, 0);

    if (currentBalance < totalPartsNeeded) {
      console.warn(
        `[Biometric SMS] Insufficient SMS balance for billingInst=${billingInstId} (has=${currentBalance}, needed=${totalPartsNeeded})`
      );
      await supabase.from('sms_logs').insert(
        prepared.map((e) => ({
          institution_id: institutionId,
          recipient: e.rawPhone.slice(0, 50),
          message: e.text.slice(0, 2000),
          parts: e.parts,
          status: 'failed',
          sms_type: finalType,
          provider: e.normPhone ? activeProvider : 'none',
          provider_message_id: null,
          provider_error: e.normPhone ? 'Insufficient SMS balance' : 'Invalid phone number',
        }))
      );
      return {
        attempted: prepared.length,
        sent: 0,
        failed: prepared.length,
        skippedReason: 'Insufficient SMS balance',
      };
    }

    const studentIdsForRpc: string[] = [];
    for (const e of validEntries) {
      const sid = e.item.studentId || '00000000-0000-0000-0000-000000000000';
      for (let i = 0; i < e.parts; i++) {
        studentIdsForRpc.push(sid);
      }
    }

    const deduction = await deductSmsBalanceSafely(
      supabase,
      billingInstId,
      totalPartsNeeded,
      studentIdsForRpc,
      validEntries[0].text
    );

    if (!deduction.ok) {
      console.warn(`[Biometric SMS] Balance deduction skipped for ${billingInstId}: ${deduction.reason}`);
      await supabase.from('sms_logs').insert(
        prepared.map((e) => ({
          institution_id: institutionId,
          recipient: e.rawPhone.slice(0, 50),
          message: e.text.slice(0, 2000),
          parts: e.parts,
          status: 'failed',
          sms_type: finalType,
          provider: e.normPhone ? activeProvider : 'none',
          provider_message_id: null,
          provider_error: e.normPhone ? deduction.reason || 'Insufficient SMS balance' : 'Invalid phone number',
        }))
      );
      return {
        attempted: prepared.length,
        sent: 0,
        failed: prepared.length,
        skippedReason: deduction.reason,
      };
    }

    // 6. Strict Gateway Credentials (Masking -> REVE only, Non-Masking -> Automas only)
    const instHasOwnReveCreds = Boolean(
      resolvedInst.reve_api_key?.trim() && resolvedInst.reve_secret_key?.trim()
    );
    const reveApiKey = (
      instHasOwnReveCreds
        ? resolvedInst.reve_api_key
        : resolvedInst.reve_api_key?.trim() || sysSettings.reve_api_key
    ).trim();
    const reveSecretKey = (
      instHasOwnReveCreds
        ? resolvedInst.reve_secret_key
        : resolvedInst.reve_secret_key?.trim() || sysSettings.reve_secret_key
    ).trim();
    const reveSenderId =
      instReveClientId || sysSettings.reve_client_id || sysSettings.reve_caller_id || 'DEENORA';

    const automasApiKey = (resolvedInst.automas_api_key || sysSettings.automas_api_key || '').trim();
    const rawAutomasSenderId = (
      resolvedInst.automas_non_masking_sender_id ||
      sysSettings.automas_non_masking_sender_id ||
      resolvedInst.automas_masking_sender_id ||
      sysSettings.automas_masking_sender_id ||
      ''
    ).trim();

    const sendSingleReve = async (entry: PreparedSmsEntry): Promise<SmsProviderResult> => {
      if (!reveApiKey || !reveSecretKey) {
        return {
          success: false,
          provider: 'reve',
          recipient: entry.rawPhone,
          errorMessage: 'REVE API Key বা Secret Key কনফিগার করা নেই',
        };
      }

      const url = `https://smpp.revesms.com:7790/sendtext?apikey=${encodeURIComponent(reveApiKey)}&secretkey=${encodeURIComponent(reveSecretKey)}&callerID=${encodeURIComponent(reveSenderId)}&toUser=${encodeURIComponent(entry.normPhone!)}&messageContent=${encodeURIComponent(entry.text)}&type=3`;

      try {
        const getResult = await httpsGet(url, GATEWAY_TIMEOUT_MS);
        const resText = getResult.text.trim();

        let isSuccess = false;
        let msgId: string | undefined = undefined;

        try {
          const j = JSON.parse(resText);
          if (j.Status === '0' || j.Status === 0 || j.status === '0' || j.status === 0) {
            isSuccess = true;
            msgId = String(j.Message_ID || j.message_id || j.MessageId || Date.now());
          } else if (
            j.Message_ID &&
            String(j.Message_ID).trim() !== '' &&
            j.Status !== '109' &&
            j.Status !== '101' &&
            !j.Text?.includes('Invalid')
          ) {
            isSuccess = true;
            msgId = String(j.Message_ID);
          }
        } catch {
          const isNumericId = /^\d+$/.test(resText);
          isSuccess =
            getResult.ok &&
            (isNumericId ||
              resText.toLowerCase().includes('success') ||
              resText.startsWith('1001') ||
              resText.toUpperCase().includes('ACCEPTD') ||
              resText.toUpperCase().includes('ACCEPTED') ||
              resText.toLowerCase().includes('submitted'));
          if (isSuccess) msgId = resText;
        }

        return {
          success: isSuccess,
          provider: 'reve',
          recipient: entry.rawPhone,
          providerMessageId: isSuccess ? msgId : undefined,
          errorCode: !isSuccess ? resText : undefined,
          errorMessage: !isSuccess ? `REVE error: ${resText}` : undefined,
        };
      } catch (err: any) {
        return {
          success: false,
          provider: 'reve',
          recipient: entry.rawPhone,
          errorMessage: err?.message || 'REVE request failed',
        };
      }
    };

    const sendSingleAutomas = async (entry: PreparedSmsEntry): Promise<SmsProviderResult> => {
      if (!automasApiKey || !rawAutomasSenderId) {
        return {
          success: false,
          provider: 'automas',
          recipient: entry.rawPhone,
          errorMessage: 'Automas API Key বা Sender ID কনফিগার করা নেই',
        };
      }

      const sender = rawAutomasSenderId.startsWith('0961')
        ? `88${rawAutomasSenderId}`
        : rawAutomasSenderId;
      const isUnicode = /[^\x00-\x7F]/.test(entry.text);

      try {
        const automasUrl = `https://api.automas.com.bd/smsapiv3?apikey=${encodeURIComponent(automasApiKey)}&sender=${encodeURIComponent(sender)}&msisdn=${encodeURIComponent(entry.normPhone!)}&smstext=${encodeURIComponent(entry.text)}&type=${isUnicode ? 'unicode' : 'text'}${isUnicode ? '&smsformat=8' : ''}`;

        const response = await fetch(automasUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        });

        const resText = await response.text();
        let parsedJson: any = null;
        try {
          parsedJson = JSON.parse(resText);
        } catch {}

        const parsed = parseAutomasResponse(parsedJson, resText);
        return {
          success: parsed.isSuccess,
          provider: 'automas',
          recipient: entry.rawPhone,
          providerMessageId: parsed.msgId,
          errorMessage: !parsed.isSuccess ? parsed.errorMsg || 'Automas delivery failed' : undefined,
        };
      } catch (err: any) {
        return {
          success: false,
          provider: 'automas',
          recipient: entry.rawPhone,
          errorMessage: err?.message || 'Automas request failed',
        };
      }
    };

    // 7. Dispatch in parallel chunks of 25
    const logRows: any[] = invalidEntries.map((e) => ({
      institution_id: institutionId,
      recipient: e.rawPhone.slice(0, 50),
      message: e.text.slice(0, 2000),
      parts: e.parts,
      status: 'failed',
      sms_type: finalType,
      provider: 'none',
      provider_message_id: null,
      provider_error: 'Invalid phone number',
    }));

    let sentCount = 0;
    let failedCount = invalidEntries.length;
    let failedPartsToRefund = 0;

    for (let i = 0; i < validEntries.length; i += CHUNK_SIZE) {
      const chunk = validEntries.slice(i, i + CHUNK_SIZE);
      const chunkResults = await Promise.all(
        chunk.map((entry) =>
          finalType === 'masking' ? sendSingleReve(entry) : sendSingleAutomas(entry)
        )
      );

      chunkResults.forEach((res, idx) => {
        const entry = chunk[idx];
        if (res.success) {
          sentCount++;
        } else {
          failedCount++;
          failedPartsToRefund += entry.parts;
        }

        logRows.push({
          institution_id: institutionId,
          recipient: entry.rawPhone.slice(0, 50),
          message: entry.text.slice(0, 2000),
          parts: entry.parts,
          status: res.success ? 'sent' : 'failed',
          sms_type: finalType,
          provider: res.provider,
          provider_message_id: res.providerMessageId
            ? String(res.providerMessageId).slice(0, 120)
            : null,
          provider_error: !res.success
            ? String(res.errorMessage || res.errorCode || 'Delivery failed').slice(0, 500)
            : null,
        });
      });
    }

    // 8. Refund parts for failed dispatches & insert accurate sms_logs
    if (failedPartsToRefund > 0) {
      await refundSmsBalanceSafely(supabase, billingInstId, failedPartsToRefund);
    }

    if (logRows.length > 0) {
      const { error: logErr } = await supabase.from('sms_logs').insert(logRows);
      if (logErr) {
        console.error('[Biometric SMS] Failed to insert sms_logs:', logErr.message);
      }
    }

    return {
      attempted: prepared.length,
      sent: sentCount,
      failed: failedCount,
    };
  } catch (err: any) {
    console.error('[Biometric SMS] Unexpected dispatch error:', err?.message || err);
    return {
      attempted: items.length,
      sent: 0,
      failed: items.length,
      skippedReason: err?.message || 'Unexpected SMS dispatch error',
    };
  }
}
