import { supabase, getAuthHeaders as getSupabaseAuthHeaders } from 'lib/supabase';
import { Student, SystemSettings, SmsProviderConfig } from 'types';
import { getSmsLengthInfo } from 'utils/smsUtils';
import { ShortcodeService } from './ShortcodeService';

const toAsciiDigits = (val?: string | null | number): string => {
  const bnMap: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
  };
  return String(val ?? '').replace(/[০-৯]/g, ch => bnMap[ch] || ch);
};

const normalizePhone = (phone?: string | null | number): string | null => {
  if (!phone) return null;
  let p = toAsciiDigits(phone).replace(/\D/g, '');
  if (p.length === 13 && p.startsWith('880')) return p;
  if (p.startsWith('0') && p.length === 11) return `88${p}`;
  if (p.startsWith('1') && p.length === 10) return `880${p}`;
  if (p.startsWith('880')) return p.slice(0, 13);
  if (p.length === 11) return `88${p}`;
  return null;
};

const getAuthHeaders = async (): Promise<Record<string, string>> => {
  return getSupabaseAuthHeaders({ 'Content-Type': 'application/json' });
};

const persistSmsLogs = async (institutionId: string, logs: any[]) => {
  if (!institutionId || !logs || logs.length === 0) return;
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/sms', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'save_sms_logs',
        institutionId,
        logs
      }),
      signal: AbortSignal.timeout(15000)
    });
    const parsed = await res.json().catch(() => ({}));
    if (res.ok && parsed.success) {
      return;
    }
    console.warn('[SMSService] API save_sms_logs failed, falling back to client insert:', parsed.error || res.status);
  } catch (apiErr) {
    console.warn('[SMSService] API save_sms_logs exception, falling back to client insert:', apiErr);
  }

  const { error } = await supabase.from('sms_logs').insert(logs);
  if (error) {
    console.error('[SMSService] Failed to insert sms_logs via client fallback:', error);
  }
};

const refundSmsBalance = async (billingInstId: string, totalFailedSms: number) => {
  if (!billingInstId || totalFailedSms <= 0) return;
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/sms', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'refund_sms_balance',
        institutionId: billingInstId,
        amount: totalFailedSms
      }),
      signal: AbortSignal.timeout(15000)
    });
    const parsed = await res.json().catch(() => ({}));
    if (res.ok && parsed.success) {
      return;
    }
  } catch (apiErr) {
    console.warn('[SMSService] API refund_sms_balance fallback:', apiErr);
  }

  const { data: instData } = await supabase
    .from('institutions')
    .select('sms_balance')
    .eq('id', billingInstId)
    .single();

  if (instData) {
    const currentBal = instData.sms_balance || 0;
    const { error } = await supabase
      .from('institutions')
      .update({ sms_balance: currentBal + totalFailedSms })
      .eq('id', billingInstId);
    if (error) {
      console.error('[SMSService] Failed to refund SMS balance via client fallback:', error);
    }
  }
};

export const SMSService = {
  getGlobalSettings: async () => {
    try {
      const { data } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', '00000000-0000-0000-0000-000000000001')
        .maybeSingle();
      
      const defaults: SystemSettings = {
        id: '00000000-0000-0000-0000-000000000001',
        reve_api_key: '', 
        reve_secret_key: '', 
        bkash_number: '০১৭৬৬-XXXXXX', 
        nagad_number: '০১৭৬৬-XXXXXX',
        support_number: '01766326edba',
        reve_caller_id: 'DEENORA',
        reve_client_id: '',
        reve_non_masking_id: '',
        automas_api_key: '',
        automas_masking_sender_id: '',
        automas_non_masking_sender_id: '',
        sms_provider_config: {
          reve: { masking_enabled: true, non_masking_enabled: true },
          automas: { masking_enabled: false, non_masking_enabled: false },
          primary: { masking: 'reve', non_masking: 'automas' },
          masking_rate: 0.55,
          non_masking_rate: 0.35
        },
        sms_rate: 0.55,
        voice_rate: 0.45,
        manager_permissions: {} as any
      };

      if (!data) return defaults;
      return {
        id: data.id || defaults.id,
        reve_api_key: (data.reve_api_key || defaults.reve_api_key).trim(),
        reve_secret_key: (data.reve_secret_key || defaults.reve_secret_key).trim(),
        reve_caller_id: (data.reve_caller_id || defaults.reve_caller_id).trim(),
        reve_client_id: (data.reve_client_id || defaults.reve_client_id).trim(),
        reve_non_masking_id: (data.reve_non_masking_id || defaults.reve_non_masking_id).trim(),
        automas_api_key: (data.automas_api_key || defaults.automas_api_key).trim(),
        automas_masking_sender_id: (data.automas_masking_sender_id || defaults.automas_masking_sender_id).trim(),
        automas_non_masking_sender_id: (data.automas_non_masking_sender_id || defaults.automas_non_masking_sender_id).trim(),
        sms_provider_config: (data.sms_provider_config || defaults.sms_provider_config) as SmsProviderConfig,
        bkash_number: data.bkash_number || defaults.bkash_number,
        nagad_number: data.nagad_number || defaults.nagad_number,
        support_number: data.support_number || defaults.support_number,
        sms_rate: data.sms_rate || defaults.sms_rate,
        voice_rate: data.voice_rate || defaults.voice_rate,
        manager_permissions: data.manager_permissions || {},
        global_update_active: data.global_update_active || false,
        global_update_message: data.global_update_message || '',
        global_update_version: data.global_update_version || 0
      } as SystemSettings;
    } catch (e) {
      return { 
        id: '00000000-0000-0000-0000-000000000001',
        reve_api_key: '', 
        reve_secret_key: '', 
        bkash_number: '০১৭৬৬-XXXXXX', 
        nagad_number: '০১৭৬৬-XXXXXX',
        support_number: '01766326edba',
        reve_caller_id: 'DEENORA', 
        reve_client_id: '',
        reve_non_masking_id: '',
        automas_api_key: '',
        automas_masking_sender_id: '',
        automas_non_masking_sender_id: '',
        sms_provider_config: {
          reve: { masking_enabled: true, non_masking_enabled: true },
          automas: { masking_enabled: false, non_masking_enabled: false },
          primary: { masking: 'reve', non_masking: 'automas' } as const,
          masking_rate: 0.55,
          non_masking_rate: 0.35
        },
        sms_rate: 0.55,
        voice_rate: 0.45,
        manager_permissions: {},
        global_update_active: false,
        global_update_message: '',
        global_update_version: 0
      } as SystemSettings;
    }
  },

  sendBulk: async (
    institutionId: string,
    students: Student[],
    message: string,
    smsTypeOrOptions:
      | 'masking'
      | 'non_masking'
      | 'unknown'
      | {
          smsType?: 'masking' | 'non_masking' | 'unknown';
          academicYear?: { id?: string; start_date?: string; end_date?: string; year_name?: string; status?: string } | null;
          examId?: string;
        } = 'unknown'
  ) => {
    const smsType: 'masking' | 'non_masking' | 'unknown' =
      typeof smsTypeOrOptions === 'string'
        ? smsTypeOrOptions
        : (smsTypeOrOptions?.smsType || 'unknown');
    const classIdByStudentId: Record<string, string> = {};
    if (typeof smsTypeOrOptions === 'object' && smsTypeOrOptions !== null && smsTypeOrOptions.academicYear) {
      students.forEach((s: any) => {
        if (s?.id && s?.class_id) {
          classIdByStudentId[String(s.id)] = String(s.class_id);
        }
      });
    }
    const shortcodeOptions =
      typeof smsTypeOrOptions === 'object' && smsTypeOrOptions !== null
        ? {
            academicYear: smsTypeOrOptions.academicYear || undefined,
            examId: smsTypeOrOptions.examId || undefined,
            ...(Object.keys(classIdByStudentId).length > 0 ? { classIdByStudentId } : {}),
          }
        : undefined;
    const [mRes, global] = await Promise.all([
      supabase.from('institutions').select('*').eq('id', institutionId).maybeSingle(),
      SMSService.getGlobalSettings()
    ]);

    const mData: any = mRes.data;
    if (mRes.error || !mData) throw new Error("Security Violation: Unauthorized Institution context.");

    // Support Branch-specific Allocated SMS Balance & Parent Masking Inheritance
    const parsedConfigJson = typeof mData.config_json === 'string'
      ? (() => { try { return JSON.parse(mData.config_json); } catch { return {}; } })()
      : (mData.config_json || {});
    const parentId = parsedConfigJson?.parent_institution_id;
    let billingInstId = institutionId;
    let balance = mData.sms_balance || 0;
    let parentInstData: any = null;

    if (parentId) {
      try {
        const { data: parentInst } = await supabase.from('institutions').select('*').eq('id', parentId).maybeSingle();
        parentInstData = parentInst;
        // If branch has its own allocated SMS balance, use branch's sms_balance directly
        if (mData.sms_balance !== undefined && mData.sms_balance !== null) {
          billingInstId = institutionId;
          balance = mData.sms_balance || 0;
        } else if (parentInst) {
          billingInstId = parentId;
          balance = parentInst.sms_balance || 0;
        }
      } catch (e) {
        console.error("Error fetching parent institution SMS settings:", e);
      }
    }

    const effectiveReveClientId = String(mData.reve_client_id || parentInstData?.reve_client_id || '').trim();
    const effectiveInstSmsType = String(
      mData.sms_type ||
      parsedConfigJson?.sms_type ||
      parentInstData?.sms_type ||
      ''
    ).trim().toLowerCase();

    let resolvedSmsType: 'masking' | 'non_masking' = 'non_masking';
    if (smsType === 'masking' || smsType === 'non_masking') {
      resolvedSmsType = smsType;
    } else if (effectiveReveClientId || effectiveInstSmsType === 'masking') {
      resolvedSmsType = 'masking';
    } else if (effectiveInstSmsType === 'non_masking') {
      resolvedSmsType = 'non_masking';
    } else {
      resolvedSmsType = global.sms_provider_config?.default_type === 'masking' ? 'masking' : 'non_masking';
    }
    const resolvedDefaultProvider = resolvedSmsType === 'masking' ? 'reve' : 'automas';
    
    // Check for shortcodes
    const hasShortcodes = /\{[a-z_]+\}/gi.test(message);
    let personalizedMessages: { studentId: string, phone: string, text: string, parts: number }[] = [];
    let totalSmsNeeded = 0;

    if (hasShortcodes) {
      const shortcodeData = await ShortcodeService.fetchShortcodeData(
        institutionId,
        students.map(s => s.id),
        shortcodeOptions
      );
      
      personalizedMessages = students.map(s => {
        const fetchedData = shortcodeData.find(d => d.id === s.id) || { student_name: s.student_name, guardian_phone: s.guardian_phone };
        const data = { ...fetchedData, ...s };
        const text = ShortcodeService.replaceShortcodes(message, data).trim();
        const { parts } = getSmsLengthInfo(text);
        return { studentId: s.id, phone: s.guardian_phone, text, parts };
      });

      totalSmsNeeded = personalizedMessages.reduce((sum, m) => sum + m.parts, 0);
    } else {
      const cleanMessage = (message || '').trim();
      const { parts } = getSmsLengthInfo(cleanMessage);
      if (parts > 7) throw new Error("SMS length exceeds the maximum limit of 7 parts.");
      totalSmsNeeded = students.length * parts;
    }
    
    if (balance < totalSmsNeeded) {
      throw new Error(`এসএমএস ব্যালেন্স পর্যাপ্ত নয়। প্রয়োজন: ${totalSmsNeeded} টি, আছে: ${balance} টি`);
    }

    const studentIdsForRpc: string[] = [];
    if (hasShortcodes) {
      personalizedMessages.forEach(m => {
        const sid = m.studentId || '00000000-0000-0000-0000-000000000000';
        for (let i = 0; i < m.parts; i++) studentIdsForRpc.push(sid);
      });
    } else {
      const cleanMessage = (message || '').trim();
      const { parts } = getSmsLengthInfo(cleanMessage);
      const ids = students.map(s => s.id || (s as any).student_id || '00000000-0000-0000-0000-000000000000');
      for (let i = 0; i < parts; i++) {
        studentIdsForRpc.push(...ids);
      }
    }

    const { data: rpcData, error: rpcError } = await supabase.rpc('send_bulk_sms_rpc', {
      p_institution_id: billingInstId,
      p_student_ids: studentIdsForRpc,
      p_message: (message || '').trim()
    });

    if (rpcError) {
      console.error("RPC Error in sendBulk:", rpcError);
      throw new Error(`ট্রানজ্যাকশন সফল হয়নি। (RLS Refused): ${rpcError.message}`);
    }
    if (rpcData && rpcData.success === false) throw new Error(rpcData.error || "ট্রানজ্যাকশন সফল হয়নি।");

    const allLogs: any[] = [];
    const chunkSize = 50;

    const processPersonalizedBatch = async (chunk: typeof personalizedMessages) => {
      const validMsgs: typeof chunk = [];
      const validLogIndices: number[] = [];
      const logs: any[] = [];
      let batchErrorStr = '';
      
      chunk.forEach(m => {
        const normPhone = normalizePhone(m.phone);
        if (!normPhone) {
          logs.push({
            institution_id: institutionId,
            recipient: m.phone || 'Unknown',
            message: m.text,
            parts: m.parts,
            status: 'failed',
            sms_type: resolvedSmsType,
            provider: 'none',
            provider_error: 'Invalid phone number'
          });
        } else {
          validMsgs.push({ ...m, phone: normPhone });
          validLogIndices.push(logs.length);
          logs.push({
            institution_id: institutionId,
            recipient: normPhone,
            message: m.text,
            parts: m.parts,
            status: 'sent',
            sms_type: resolvedSmsType,
            provider: 'pending'
          });
        }
      });

      if (validMsgs.length > 0) {
        const messageItems = validMsgs.map(m => ({
          recipient: m.phone,
          text: m.text
        }));

        try { 
          const headers = await getAuthHeaders();
          const res = await fetch('/api/sms', { 
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'send_routed_sms',
              smsType: resolvedSmsType,
              institutionId,
              messages: messageItems
            }),
            signal: AbortSignal.timeout(60000)
          }); 

          const parsed = await res.json();

          if (!res.ok || parsed.success === false) {
            logs.forEach(l => { if (l.status === 'sent') l.status = 'failed'; });
            batchErrorStr = parsed.error || 'এসএমএস পাঠাতে ব্যর্থ হয়েছে।';
          } else if (parsed.results) {
            const activeProvider = parsed.provider || resolvedDefaultProvider;
            let failCount = 0;
            parsed.results.forEach((r: any, idx: number) => {
              const logIdx = validLogIndices[idx];
              const log = logIdx !== undefined ? logs[logIdx] : undefined;
              if (log) {
                log.provider = r.provider || activeProvider;
                log.sms_type = parsed.smsType || resolvedSmsType;
                log.provider_message_id = r.providerMessageId || null;
                log.provider_error = r.errorMessage || r.errorCode || null;

                if (!r.success) {
                  log.status = 'failed';
                  failCount++;
                }
              }
              if (!r.success && r.errorMessage && !batchErrorStr) {
                batchErrorStr = r.errorMessage;
              }
            });
            if (failCount < parsed.results.length) {
              batchErrorStr = '';
            }
          }
        } catch (err: any) { 
          console.warn("Personalized SMS batch failed:", err); 
          logs.forEach(l => { if (l.status === 'sent') l.status = 'failed'; });
          batchErrorStr = err.name === 'TimeoutError' ? 'এসএমএস সার্ভার সাড়া দিচ্ছে না (Request Timeout)' : (err.message || 'নেটওয়ার্ক সংযোগে সমস্যা (Failed to fetch)');
        }
      }
      
      if (logs.length > 0) {
        await persistSmsLogs(institutionId, logs);
        allLogs.push(...logs);
      }

      if (batchErrorStr) {
        throw new Error(batchErrorStr);
      }
    };

    const processStandardBatch = async (chunkStudents: Student[]) => {
      const { parts } = getSmsLengthInfo(message);
      const validMsgs: Student[] = [];
      const validLogIndices: number[] = [];
      const logs: any[] = [];
      let batchErrorStr = '';
      
      chunkStudents.forEach(s => {
        const normPhone = normalizePhone(s.guardian_phone);
        if (!normPhone) {
          logs.push({
            institution_id: institutionId,
            recipient: s.guardian_phone || 'Unknown',
            message: message,
            parts: parts,
            status: 'failed',
            sms_type: resolvedSmsType,
            provider: 'none',
            provider_error: 'Invalid phone number'
          });
        } else {
          validMsgs.push({ ...s, guardian_phone: normPhone });
          validLogIndices.push(logs.length);
          logs.push({
            institution_id: institutionId,
            recipient: normPhone,
            message: message,
            parts: parts,
            status: 'sent',
            sms_type: resolvedSmsType,
            provider: 'pending'
          });
        }
      });

      if (validMsgs.length > 0) {
        const messageItems = validMsgs.map(s => ({
          recipient: s.guardian_phone,
          text: message
        }));

        try { 
          const headers = await getAuthHeaders();
          const res = await fetch('/api/sms', { 
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'send_routed_sms',
              smsType: resolvedSmsType,
              institutionId,
              messages: messageItems
            }),
            signal: AbortSignal.timeout(60000)
          }); 

          const parsed = await res.json();

          if (!res.ok || parsed.success === false) {
            logs.forEach(l => { if (l.status === 'sent') l.status = 'failed'; });
            batchErrorStr = parsed.error || 'এসএমএস পাঠাতে ব্যর্থ হয়েছে।';
          } else if (parsed.results) {
            const activeProvider = parsed.provider || resolvedDefaultProvider;
            let failCount = 0;
            parsed.results.forEach((r: any, idx: number) => {
              const logIdx = validLogIndices[idx];
              const log = logIdx !== undefined ? logs[logIdx] : undefined;
              if (log) {
                log.provider = r.provider || activeProvider;
                log.sms_type = parsed.smsType || resolvedSmsType;
                log.provider_message_id = r.providerMessageId || null;
                log.provider_error = r.errorMessage || r.errorCode || null;

                if (!r.success) {
                  log.status = 'failed';
                  failCount++;
                }
              }
              if (!r.success && r.errorMessage && !batchErrorStr) {
                batchErrorStr = r.errorMessage;
              }
            });
            if (failCount < parsed.results.length) {
              batchErrorStr = '';
            }
          }
        } catch (err: any) { 
          console.warn("SMS batch failed:", err); 
          logs.forEach(l => { if (l.status === 'sent') l.status = 'failed'; });
          batchErrorStr = err.name === 'TimeoutError' ? 'এসএমএস সার্ভার সাড়া দিচ্ছে না (Request Timeout)' : (err.message || 'নেটওয়ার্ক সংযোগে সমস্যা (Failed to fetch)');
        }
      }
      
      if (logs.length > 0) {
        await persistSmsLogs(institutionId, logs);
        allLogs.push(...logs);
      }

      if (batchErrorStr) {
        throw new Error(batchErrorStr);
      }
    };

    let throwError: Error | null = null;
    const concurrencyLimit = 3;

    try {
      if (hasShortcodes) {
        for (let i = 0; i < personalizedMessages.length; i += chunkSize * concurrencyLimit) {
          const currentBatchChunks = [];
          for (let j = 0; j < concurrencyLimit; j++) {
            const start = i + (j * chunkSize);
            if (start < personalizedMessages.length) {
              currentBatchChunks.push(personalizedMessages.slice(start, start + chunkSize));
            }
          }
          await Promise.all(currentBatchChunks.map(processPersonalizedBatch));
        }
      } else {
        for (let i = 0; i < students.length; i += chunkSize * concurrencyLimit) {
          const currentBatchChunks = [];
          for (let j = 0; j < concurrencyLimit; j++) {
            const start = i + (j * chunkSize);
            if (start < students.length) {
              currentBatchChunks.push(students.slice(start, start + chunkSize));
            }
          }
          await Promise.all(currentBatchChunks.map(processStandardBatch));
        }
      }
    } catch (err: any) {
      throwError = err;
    } finally {
      // Calculate total failed SMS parts to refund
      const totalFailedSms = allLogs
        .filter(l => l.status === 'failed')
        .reduce((sum, l) => sum + (Number(l.parts) || 1), 0);

      if (totalFailedSms > 0) {
        console.log(`Refunding ${totalFailedSms} failed SMS to institution ${billingInstId}`);
        try {
          await refundSmsBalance(billingInstId, totalFailedSms);
        } catch (refundErr) {
          console.error("Failed to refund SMS balance:", refundErr);
        }
      }

      if (throwError) {
        throw throwError;
      }
    }

    return { success: true };
  },

  sendDirect: async (
    phone: string,
    message: string,
    institutionId?: string,
    smsType: 'masking' | 'non_masking' | 'unknown' = 'unknown'
  ) => {
    const target = normalizePhone(phone);
    let finalStatus = 'sent';
    let throwErrorMsg = '';
    let usedProvider = smsType === 'non_masking' ? 'automas' : 'reve';
    let providerMsgId = '';
    let providerErr = '';
    let parsed: any = null;
    let resolvedDirectSmsType: 'masking' | 'non_masking' | 'unknown' = smsType;

    if (resolvedDirectSmsType === 'unknown' && institutionId) {
      try {
        const [{ data: instInfo }, global] = await Promise.all([
          supabase.from('institutions').select('*').eq('id', institutionId).maybeSingle(),
          SMSService.getGlobalSettings()
        ]);
        const cfg = typeof instInfo?.config_json === 'string'
          ? (() => { try { return JSON.parse(instInfo.config_json); } catch { return {}; } })()
          : (instInfo?.config_json || {});
        let hasMasking = Boolean(String(instInfo?.reve_client_id || '').trim()) || (instInfo as any)?.sms_type === 'masking' || cfg?.sms_type === 'masking';
        if (!hasMasking && cfg?.parent_institution_id) {
          const { data: pInst } = await supabase.from('institutions').select('*').eq('id', cfg.parent_institution_id).maybeSingle();
          hasMasking = Boolean(String(pInst?.reve_client_id || '').trim()) || (pInst as any)?.sms_type === 'masking';
        }
        if (hasMasking) {
          resolvedDirectSmsType = 'masking';
          usedProvider = 'reve';
        } else if ((instInfo as any)?.sms_type === 'non_masking' || cfg?.sms_type === 'non_masking') {
          resolvedDirectSmsType = 'non_masking';
          usedProvider = 'automas';
        } else {
          resolvedDirectSmsType = global.sms_provider_config?.default_type === 'masking' ? 'masking' : 'non_masking';
          usedProvider = resolvedDirectSmsType === 'masking' ? 'reve' : 'automas';
        }
      } catch (e) {
        // Let /api/sms resolve from server DB if client lookup fails
      }
    }
    
    if (!target) {
      finalStatus = 'failed';
      providerErr = 'Invalid phone number';
    } else {
      try { 
        const headers = await getAuthHeaders();
        const res = await fetch('/api/sms', { 
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'send_routed_sms',
            smsType: resolvedDirectSmsType,
            institutionId,
            messages: [{ recipient: phone, text: message }]
          }),
          signal: AbortSignal.timeout(15000)
        });

        parsed = await res.json();
        if (!res.ok || parsed.success === false) {
          finalStatus = 'failed';
          throwErrorMsg = parsed.error || 'এসএমএস পাঠাতে ব্যর্থ হয়েছে।';
        } else if (parsed.results && parsed.results.length > 0) {
          const r = parsed.results[0];
          usedProvider = r.provider || parsed.provider || usedProvider;
          providerMsgId = r.providerMessageId || '';
          providerErr = r.errorMessage || r.errorCode || '';

          if (!r.success) {
            finalStatus = 'failed';
            throwErrorMsg = providerErr || 'এসএমএস পাঠাতে ব্যর্থ হয়েছে।';
          }
        }
      } catch (e: any) { 
        console.warn("Direct SMS failed:", e);
        finalStatus = 'failed';
        throwErrorMsg = e.name === 'TimeoutError' ? 'এসএমএস সার্ভার সাড়া দিচ্ছে না (Request Timeout)' : (e.message || 'নেটওয়ার্ক সংযোগে সমস্যা (Failed to fetch)');
      }
    }
    
    if (institutionId) {
      const { parts } = getSmsLengthInfo(message);
      await persistSmsLogs(institutionId, [{
        institution_id: institutionId,
        recipient: phone || 'Unknown',
        message: message,
        parts: parts,
        status: finalStatus,
        sms_type: parsed?.smsType || (resolvedDirectSmsType === 'unknown' ? 'non_masking' : resolvedDirectSmsType),
        provider: usedProvider,
        provider_message_id: providerMsgId || null,
        provider_error: providerErr || null
      }]);
    }

    if (throwErrorMsg) {
      throw new Error(throwErrorMsg);
    }
  },

  getHistory: async (institutionId: string) => {
    try {
      const normalizePhoneKey = (p: any): string => {
        if (!p) return '';
        const digits = toAsciiDigits(p).replace(/\D/g, '');
        if (digits.length === 11 && digits.startsWith('01')) return digits;
        if (digits.length === 13 && digits.startsWith('8801')) return digits.slice(2);
        if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
        return digits;
      };

      let logsData: any[] = [];
      let studentsData: any[] = [];
      let classesData: any[] = [];
      let teachersData: any[] = [];

      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/sms', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'get_history', institutionId })
        });
        const apiJson = await res.json();
        if (res.ok && apiJson.success) {
          logsData = apiJson.smsLogs || [];
          studentsData = apiJson.students || [];
          classesData = apiJson.classes || [];
          teachersData = apiJson.teachers || [];
        } else {
          throw new Error(apiJson.error || 'API fetch failed');
        }
      } catch (apiErr) {
        console.warn("[SMSService] API get_history failed, falling back to client query:", apiErr);
        const [{ data, error }, { data: students }, { data: classes }, { data: teachers }] = await Promise.all([
          supabase
            .from('sms_logs')
            .select('*')
            .eq('institution_id', institutionId)
            .order('created_at', { ascending: false })
            .limit(100),
          supabase
            .from('students')
            .select('student_name, roll, guardian_phone, guardian_phone_2, class_id')
            .eq('institution_id', institutionId),
          supabase
            .from('classes')
            .select('id, class_name')
            .eq('institution_id', institutionId),
          supabase
            .from('teachers')
            .select('name:teacher_name, phone:mobile, teacher_name, mobile')
            .eq('institution_id', institutionId)
        ]);

        if (error && error.code !== '42P01') throw error;
        logsData = data || [];
        studentsData = students || [];
        classesData = classes || [];
        teachersData = teachers || [];
      }

      const classMap: Record<string, string> = {};
      if (classesData) {
        classesData.forEach(c => {
          if (c.id && c.class_name) classMap[c.id] = c.class_name;
        });
      }

      const phoneMap: Record<string, { name: string; class_name?: string; roll?: any; type: 'student' | 'teacher' }> = {};

      if (studentsData) {
        studentsData.forEach(s => {
          const cName = s.class_id ? classMap[s.class_id] : undefined;
          const info = { name: s.student_name, class_name: cName, roll: s.roll, type: 'student' as const };
          if (s.guardian_phone) {
            const k = normalizePhoneKey(s.guardian_phone);
            if (k) phoneMap[k] = info;
          }
          if (s.guardian_phone_2) {
            const k = normalizePhoneKey(s.guardian_phone_2);
            if (k) phoneMap[k] = info;
          }
        });
      }

      if (teachersData) {
        teachersData.forEach(t => {
          if (t.phone) {
            const k = normalizePhoneKey(t.phone);
            if (k) phoneMap[k] = { name: t.name, class_name: 'শিক্ষক', type: 'teacher' };
          }
        });
      }
      
      const safeData = logsData || [];
      return safeData.map(log => {
        const k = normalizePhoneKey(log.recipient);
        const recipientInfo = phoneMap[k] || null;

        return {
          date: log.created_at,
          recipient: log.recipient,
          message: log.message,
          parts: log.parts || 1,
          status: log.status,
          provider: log.provider || 'reve',
          sms_type: log.sms_type || 'masking',
          provider_message_id: log.provider_message_id || null,
          reason: log.provider_error || null,
          student_name: recipientInfo?.name || null,
          class_name: recipientInfo?.class_name || null,
          roll: recipientInfo?.roll || null,
          recipient_type: recipientInfo?.type || null
        };
      });
    } catch (error) {
      console.error("Error in getHistory:", error);
      return [];
    }
  }
};
