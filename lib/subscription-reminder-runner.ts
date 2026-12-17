import https from 'node:https';
import crypto from 'node:crypto';
import type { SubscriptionReminderConfig } from '../src/types.js';
import {
  extractPaidMonths,
  formatDateStrReadable,
  formatMonthReadable,
  getDhakaDayOfMonth,
  getDhakaExpiryInfo,
  getDhakaMonthKey,
  getDhakaTodayDateStr,
  isInstitutionPaidForMonth,
  isUnexpiredTrialInstitution,
  parseInstitutionConfig,
  toBanglaDigits,
} from '../src/utils/subscriptionUtils.js';

const AWAJ_BASE_URL = 'https://api.awajdigital.com/api';
const SYSTEM_SETTINGS_ID = '00000000-0000-0000-0000-000000000001';

export const DEFAULT_SUBSCRIPTION_EXPIRY_SMS_TEMPLATE =
  'সম্মানিত এডমিন, "{institution_name}" এর সফটওয়্যার সাবস্ক্রিপশন মেয়াদ আর {days} দিন বাকি ({expiry_date})। নিরবচ্ছিন্ন সেবা চালু রাখতে দ্রুত নবায়ন করুন। ধন্যবাদ - Deenora';

export const DEFAULT_MONTHLY_SMS_TEMPLATE_BN =
  'সম্মানিত এডমিন, "{institution_name}" এর {month} মাসের সফটওয়্যার সাবস্ক্রিপশন ফি পরিশোধের শেষ তারিখ {deadline} (১৫ তারিখ)। ১৬ তারিখে অ্যাকাউন্ট বন্ধ হওয়ার আগে দ্রুত পরিশোধ করুন। ধন্যবাদ - Deenora';

export const DEFAULT_SUBSCRIPTION_REMINDER_CONFIG: SubscriptionReminderConfig = {
  sms: {
    enabled: true,
    remind_3d_before: true,
    remind_1d_before: true,
    template_bn: DEFAULT_MONTHLY_SMS_TEMPLATE_BN,
  },
  voice: {
    enabled: false,
    remind_3d_before: true,
    remind_1d_before: true,
    voice_template_id: null,
    voice_template_title: null,
  },
  in_app: {
    enabled: true,
    show_3_days_before: true,
    show_1_day_before: true,
    title_bn: 'মাসিক সাবস্ক্রিপশন নবায়ন সতর্কতা',
    message_bn: 'পেমেন্টের শেষ তারিখ ১৫ তারিখ। ১৬ তারিখে অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হয়ে যাবে।',
  },
  auto_deactivate_on_16th: false,
  last_cron_run_at: null,
  last_cron_summary: null,
};

export interface SubscriptionReminderSettings {
  enabled: boolean;
  include_day_zero: boolean;
  template_text: string;
  last_cron_run_at?: string | null;
  last_cron_summary?: {
    run_at: string;
    trigger: 'cron' | 'manual';
    checked: number;
    matched: number;
    sent: number;
    skipped: number;
    failed: number;
    message: string;
  } | null;
}

export interface ExpiringInstitutionItem {
  id: string;
  name: string;
  phone: string;
  normalized_phone: string;
  status: string;
  package_name: string;
  subscription_type: 'monthly' | 'quarterly' | 'yearly';
  expiry_date: string;
  expiry_date_bn: string;
  days_remaining: number;
  last_expiry_reminder_key: string | null;
  last_expiry_reminder_at: string | null;
  last_manual_expiry_sms_at: string | null;
  milestone_sent: boolean;
}

export interface MonthlyUnpaidInstitutionItem {
  id: string;
  name: string;
  phone: string;
  normalized_phone: string;
  status: string;
  package_name: string;
  package_rate: number;
  subscription_type: 'monthly' | 'quarterly' | 'yearly';
  subscription_end: string | null;
  subscription_end_bn: string;
  paid_months: string[];
  manual_activation_month: string | null;
  sent_flags: {
    sms_12: boolean;
    sms_14: boolean;
    voice_12: boolean;
    voice_14: boolean;
  };
}

function normalizeDigits(val: unknown): string {
  const bnMap: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
  };
  return String(val ?? '').replace(/[০-৯]/g, (ch) => bnMap[ch] || ch);
}

export function normalizeBdMobile01(raw: unknown): string {
  const digits = normalizeDigits(raw).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) return digits;
  if (digits.length === 13 && digits.startsWith('8801')) return digits.slice(2);
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  return '';
}

export function getSubscriptionReminderConfig(sysSettings: any): SubscriptionReminderConfig {
  const pCfg =
    sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
      ? sysSettings.sms_provider_config
      : {};
  const raw =
    pCfg.subscription_reminder_config && typeof pCfg.subscription_reminder_config === 'object'
      ? pCfg.subscription_reminder_config
      : {};

  const rawSms = raw.sms && typeof raw.sms === 'object' ? raw.sms : {};
  const rawVoice = raw.voice && typeof raw.voice === 'object' ? raw.voice : {};
  const rawInApp = raw.in_app && typeof raw.in_app === 'object' ? raw.in_app : {};

  return {
    sms: {
      enabled: rawSms.enabled !== false,
      remind_3d_before: rawSms.remind_3d_before !== false,
      remind_1d_before: rawSms.remind_1d_before !== false,
      template_bn:
        typeof rawSms.template_bn === 'string' && rawSms.template_bn.trim().length > 0
          ? rawSms.template_bn.trim()
          : DEFAULT_MONTHLY_SMS_TEMPLATE_BN,
    },
    voice: {
      enabled: rawVoice.enabled === true,
      remind_3d_before: rawVoice.remind_3d_before !== false,
      remind_1d_before: rawVoice.remind_1d_before !== false,
      voice_template_id:
        typeof rawVoice.voice_template_id === 'string' && rawVoice.voice_template_id.trim().length > 0
          ? rawVoice.voice_template_id.trim()
          : null,
      voice_template_title:
        typeof rawVoice.voice_template_title === 'string' && rawVoice.voice_template_title.trim().length > 0
          ? rawVoice.voice_template_title.trim()
          : null,
    },
    in_app: {
      enabled: rawInApp.enabled !== false,
      show_3_days_before: rawInApp.show_3_days_before !== false,
      show_1_day_before: rawInApp.show_1_day_before !== false,
      title_bn:
        typeof rawInApp.title_bn === 'string' && rawInApp.title_bn.trim().length > 0
          ? rawInApp.title_bn.trim()
          : DEFAULT_SUBSCRIPTION_REMINDER_CONFIG.in_app.title_bn,
      message_bn:
        typeof rawInApp.message_bn === 'string' && rawInApp.message_bn.trim().length > 0
          ? rawInApp.message_bn.trim()
          : DEFAULT_SUBSCRIPTION_REMINDER_CONFIG.in_app.message_bn,
    },
    auto_deactivate_on_16th: raw.auto_deactivate_on_16th === true,
    last_cron_run_at: raw.last_cron_run_at || null,
    last_cron_summary: raw.last_cron_summary || null,
  };
}

export function sanitizeInAppBannerConfig(
  cfg: SubscriptionReminderConfig
): SubscriptionReminderConfig['in_app'] {
  return {
    enabled: cfg.in_app.enabled !== false,
    show_3_days_before: cfg.in_app.show_3_days_before !== false,
    show_1_day_before: cfg.in_app.show_1_day_before !== false,
    title_bn: cfg.in_app.title_bn || DEFAULT_SUBSCRIPTION_REMINDER_CONFIG.in_app.title_bn,
    message_bn: cfg.in_app.message_bn || DEFAULT_SUBSCRIPTION_REMINDER_CONFIG.in_app.message_bn,
  };
}

export async function readLegacyAutoDeactivationFlag(supabase: any): Promise<boolean | null> {
  try {
    const { data, error } = await supabase
      .from('institutions')
      .select('id, config_json')
      .eq('name', 'SYSTEM_GLOBAL_INTERNAL')
      .limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const cfg = parseInstitutionConfig(data[0]?.config_json);
    if (typeof cfg.auto_deactivation_enabled === 'boolean') {
      return cfg.auto_deactivation_enabled;
    }
    return null;
  } catch {
    return null;
  }
}

export async function syncLegacyAutoDeactivationFlag(supabase: any, enabled: boolean): Promise<void> {
  try {
    const { data: sysInsts, error: fetchErr } = await supabase
      .from('institutions')
      .select('id, config_json')
      .eq('name', 'SYSTEM_GLOBAL_INTERNAL')
      .limit(1);
    if (fetchErr) return;

    if (!Array.isArray(sysInsts) || sysInsts.length === 0) {
      await supabase.from('institutions').insert([
        {
          name: 'SYSTEM_GLOBAL_INTERNAL',
          institution_type: 'system',
          is_active: true,
          is_super_admin: false,
          config_json: { auto_deactivation_enabled: enabled },
          theme: 'default',
        },
      ]);
      return;
    }

    const row = sysInsts[0];
    const cfg = parseInstitutionConfig(row.config_json);
    await supabase
      .from('institutions')
      .update({
        config_json: {
          ...cfg,
          auto_deactivation_enabled: enabled,
        },
      })
      .eq('id', row.id);
  } catch (err) {
    console.warn('[AutoDeactivate] Failed to sync legacy SYSTEM_GLOBAL_INTERNAL flag:', err);
  }
}

export async function getEffectiveSubscriptionReminderConfig(
  supabase: any,
  sysSettings: any
): Promise<SubscriptionReminderConfig> {
  const baseConfig = getSubscriptionReminderConfig(sysSettings);
  const pCfg =
    sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
      ? sysSettings.sms_provider_config
      : {};
  const raw =
    pCfg.subscription_reminder_config && typeof pCfg.subscription_reminder_config === 'object'
      ? pCfg.subscription_reminder_config
      : {};

  // If system_settings has never explicitly persisted auto_deactivate_on_16th,
  // respect the legacy AdminPanel "Deactivated Mode" toggle stored on SYSTEM_GLOBAL_INTERNAL.
  if (typeof raw.auto_deactivate_on_16th !== 'boolean') {
    const legacyFlag = await readLegacyAutoDeactivationFlag(supabase);
    if (legacyFlag === true) {
      return {
        ...baseConfig,
        auto_deactivate_on_16th: true,
      };
    }
  }

  return baseConfig;
}

export function getSubscriptionReminderSettings(sysSettings: any): SubscriptionReminderSettings {
  const pCfg =
    sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
      ? sysSettings.sms_provider_config
      : {};
  const raw =
    pCfg.subscription_expiry_reminders && typeof pCfg.subscription_expiry_reminders === 'object'
      ? pCfg.subscription_expiry_reminders
      : {};

  return {
    enabled: raw.enabled !== false,
    include_day_zero: raw.include_day_zero === true,
    template_text:
      typeof raw.template_text === 'string' && raw.template_text.trim().length > 0
        ? raw.template_text.trim()
        : DEFAULT_SUBSCRIPTION_EXPIRY_SMS_TEMPLATE,
    last_cron_run_at: raw.last_cron_run_at || null,
    last_cron_summary: raw.last_cron_summary || null,
  };
}

export function renderSubscriptionExpiryMessage(
  templateText: string,
  params: {
    institutionName: string;
    daysRemaining: number;
    expiryDateBn: string;
  }
): string {
  const base = (templateText || DEFAULT_SUBSCRIPTION_EXPIRY_SMS_TEMPLATE).trim();
  const days = Math.max(0, Math.round(Number(params.daysRemaining) || 0));
  let rendered = base;

  if (days === 0) {
    rendered = rendered
      .replace(/আর\s*\{days\}\s*দিন\s*বাকি/gi, 'আজই শেষ হচ্ছে')
      .replace(/আর\s*\{days\}\s*দিন\s*পর/gi, 'আজই');
  }

  return rendered
    .replace(/\{institution_name\}/gi, params.institutionName || 'প্রতিষ্ঠান')
    .replace(/\{days\}/gi, toBanglaDigits(days))
    .replace(/\{expiry_date\}/gi, params.expiryDateBn || '')
    .trim();
}

export function renderMonthlyReminderMessage(
  templateText: string,
  params: {
    institutionName: string;
    monthLabelBn: string;
    deadlineBn: string;
  }
): string {
  const base = (templateText || DEFAULT_MONTHLY_SMS_TEMPLATE_BN).trim();
  return base
    .replace(/\{institution_name\}/gi, params.institutionName || 'প্রতিষ্ঠান')
    .replace(/\{month\}/gi, params.monthLabelBn || '')
    .replace(/\{deadline\}/gi, params.deadlineBn || '১৫ তারিখ')
    .trim();
}

async function httpsGetText(
  url: string,
  agent: https.Agent,
  timeoutMs = 12000
): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    try {
      const req = https.get(url, { agent }, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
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

function resolveSystemGateway(sysSettings: any): {
  provider: 'reve' | 'automas' | null;
  reveApiKey: string;
  reveSecretKey: string;
  reveSenderId: string;
  automasApiKey: string;
  automasSenderId: string;
} {
  const pCfg =
    sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
      ? sysSettings.sms_provider_config
      : {};

  const reveApiKey = String(sysSettings?.reve_api_key || process.env.REVE_API_KEY || '').trim();
  const reveSecretKey = String(sysSettings?.reve_secret_key || process.env.REVE_SECRET_KEY || '').trim();
  const reveSenderId =
    String(
      sysSettings?.reve_non_masking_id ||
        sysSettings?.reve_caller_id ||
        sysSettings?.reve_client_id ||
        process.env.REVE_CALLER_ID ||
        'DEENORA'
    ).trim() || 'DEENORA';

  const automasApiKey = String(sysSettings?.automas_api_key || process.env.AUTOMAS_API_KEY || '').trim();
  const automasSenderId = String(
    sysSettings?.automas_non_masking_sender_id ||
      sysSettings?.automas_masking_sender_id ||
      process.env.AUTOMAS_SENDER_ID ||
      ''
  ).trim();

  const hasReve = Boolean(reveApiKey && reveSecretKey);
  const hasAutomas = Boolean(automasApiKey && automasSenderId);
  const preferredNonMasking = pCfg?.primary?.non_masking || 'automas';

  let provider: 'reve' | 'automas' | null = null;
  if (preferredNonMasking === 'reve' && hasReve) provider = 'reve';
  else if (preferredNonMasking === 'automas' && hasAutomas) provider = 'automas';
  else if (hasAutomas) provider = 'automas';
  else if (hasReve) provider = 'reve';

  return {
    provider,
    reveApiKey,
    reveSecretKey,
    reveSenderId,
    automasApiKey,
    automasSenderId,
  };
}

/**
 * Dispatches one SMS strictly through the platform's own global gateway credentials.
 * NEVER checks or deducts customer `institutions.sms_balance`.
 */
export async function sendSystemSubscriptionSms(
  sysSettings: any,
  phone01: string,
  messageText: string
): Promise<{ ok: boolean; provider: 'reve' | 'automas' | null; messageId?: string | null; error?: string }> {
  const cleanPhone = normalizeBdMobile01(phone01);
  if (!cleanPhone) {
    return { ok: false, provider: null, error: 'সঠিক ১১ সংখ্যার মোবাইল নম্বর পাওয়া যায়নি।' };
  }

  const gw = resolveSystemGateway(sysSettings);
  if (!gw.provider) {
    return { ok: false, provider: null, error: 'সিস্টেম SMS গেটওয়ে কনফিগার করা নেই।' };
  }

  const msisdn = `88${cleanPhone}`;
  const cleanMsg = String(messageText || '').trim();
  if (!cleanMsg) {
    return { ok: false, provider: gw.provider, error: 'মেসেজের টেক্সট খালি।' };
  }

  try {
    if (gw.provider === 'reve') {
      const agent = new https.Agent({ keepAlive: true });
      const url = `https://smpp.revesms.com:7790/sendtext?apikey=${encodeURIComponent(
        gw.reveApiKey
      )}&secretkey=${encodeURIComponent(gw.reveSecretKey)}&callerID=${encodeURIComponent(
        gw.reveSenderId
      )}&toUser=${encodeURIComponent(msisdn)}&messageContent=${encodeURIComponent(cleanMsg)}&type=3`;
      const res = await httpsGetText(url, agent, 12000);
      const text = res.text.trim();
      try {
        const j = JSON.parse(text);
        if (j.Status === '0' || j.Status === 0 || j.status === '0' || j.status === 0) {
          return { ok: true, provider: 'reve', messageId: String(j.Message_ID || j.message_id || Date.now()) };
        }
        if (j.Message_ID && j.Status !== '109' && j.Status !== '101') {
          return { ok: true, provider: 'reve', messageId: String(j.Message_ID) };
        }
        return { ok: false, provider: 'reve', error: `REVE error: ${text.slice(0, 180)}` };
      } catch {
        const plainOk = res.ok && (/^\d+$/.test(text) || /success|acceptd|accepted|submitted/i.test(text));
        if (plainOk) {
          return { ok: true, provider: 'reve', messageId: text.slice(0, 100) };
        }
        return { ok: false, provider: 'reve', error: `REVE error: ${text.slice(0, 180)}` };
      }
    }

    let sender = gw.automasSenderId;
    if (sender.startsWith('0961')) sender = `88${sender}`;
    const isUnicode = /[^\x00-\x7F]/.test(cleanMsg);
    const url = `https://api.automas.com.bd/smsapiv3?apikey=${encodeURIComponent(
      gw.automasApiKey
    )}&sender=${encodeURIComponent(sender)}&msisdn=${encodeURIComponent(
      msisdn
    )}&smstext=${encodeURIComponent(cleanMsg)}&type=${isUnicode ? 'unicode' : 'text'}${
      isUnicode ? '&smsformat=8' : ''
    }`;

    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(12000) });
    const text = (await response.text()).trim();
    let j: any = null;
    try {
      j = JSON.parse(text);
    } catch {}

    if (j) {
      if (Array.isArray(j.response) && j.response[0] && Number(j.response[0].status) === 0) {
        return {
          ok: true,
          provider: 'automas',
          messageId: String(j.response[0].id || j.response[0].sid || Date.now()),
        };
      }
      if (
        Number(j.response) === 0 ||
        Number(j.status) === 0 ||
        j.status === 'SUCCESS' ||
        j.status === 'success' ||
        [0, 200, 202].includes(Number(j.response_code))
      ) {
        return {
          ok: true,
          provider: 'automas',
          messageId: String(j.id || j.message_id || Date.now()),
        };
      }
      return { ok: false, provider: 'automas', error: `Automas error: ${text.slice(0, 180)}` };
    }

    if (text === '0' || /success|submitted/i.test(text)) {
      return { ok: true, provider: 'automas', messageId: String(Date.now()) };
    }
    return { ok: false, provider: 'automas', error: `Automas error: ${text.slice(0, 180)}` };
  } catch (err: any) {
    return { ok: false, provider: gw.provider, error: err?.message || 'SMS gateway failed' };
  }
}

async function resolvePlatformVoiceSender(supabase: any): Promise<string> {
  try {
    const { data } = await supabase
      .from('institutions')
      .select('voice_sender_id')
      .eq('is_super_admin', true)
      .limit(1)
      .maybeSingle();

    let senderNum = String(data?.voice_sender_id || '09610993084').trim();
    if (senderNum.startsWith('88096')) {
      senderNum = senderNum.replace(/^88/, '');
    }
    if (!senderNum.startsWith('096')) {
      senderNum = '09610993084';
    }
    return senderNum;
  } catch {
    return '09610993084';
  }
}

async function resolvePlatformVoiceTemplate(supabase: any, voiceTemplateId: string) {
  const { data: tpl, error } = await supabase
    .from('voice_templates')
    .select('id, title, provider_voice_name, file_url, admin_status, provider_status, institution_id')
    .eq('id', voiceTemplateId)
    .maybeSingle();

  if (error || !tpl) {
    return { ok: false as const, error: 'নির্বাচিত ভয়েস টেমপ্লেট পাওয়া যায়নি।' };
  }

  // Only allow global voices (institution_id = null) or voices uploaded by a super admin institution
  if (tpl.institution_id) {
    const { data: ownerInst } = await supabase
      .from('institutions')
      .select('id, is_super_admin, institution_type')
      .eq('id', tpl.institution_id)
      .maybeSingle();
    const isAdminVoice = Boolean(ownerInst?.is_super_admin || ownerInst?.institution_type === 'system');
    if (!isAdminVoice) {
      return { ok: false as const, error: 'শুধুমাত্র গ্লোবাল বা সুপার অ্যাডমিনের ভয়েস টেমপ্লেট নির্বাচন করুন।' };
    }
  }

  const adminSt = String(tpl.admin_status || 'approved').toLowerCase();
  if (adminSt === 'rejected') {
    return { ok: false as const, error: 'নির্বাচিত ভয়েস টেমপ্লেটটি বাতিল করা হয়েছে।' };
  }

  return { ok: true as const, template: tpl };
}

/**
 * Dispatches platform subscription voice reminders via Awaj Digital.
 * NEVER deducts customer `institutions.balance` or `sms_balance`.
 */
export async function sendMonthlyVoiceReminder(
  supabase: any,
  voiceTemplateId: string,
  phoneNumbers01: string[]
): Promise<{
  ok: boolean;
  sentCount: number;
  failedCount: number;
  voiceTitle?: string;
  error?: string;
}> {
  const awajToken = (process.env.AWAJ_API_TOKEN || '').trim();
  if (!awajToken) {
    return {
      ok: false,
      sentCount: 0,
      failedCount: phoneNumbers01.length,
      error: 'AWAJ_API_TOKEN কনফিগার করা নেই।',
    };
  }

  const tplCheck = await resolvePlatformVoiceTemplate(supabase, voiceTemplateId);
  if (!tplCheck.ok) {
    return {
      ok: false,
      sentCount: 0,
      failedCount: phoneNumbers01.length,
      error: tplCheck.error,
    };
  }

  const tpl = tplCheck.template;
  const uniquePhones = Array.from(new Set(phoneNumbers01.map((p) => normalizeBdMobile01(p)).filter(Boolean)));
  if (uniquePhones.length === 0) {
    return { ok: true, sentCount: 0, failedCount: 0, voiceTitle: tpl.title };
  }

  const senderNum = await resolvePlatformVoiceSender(supabase);
  const rawVoiceKey = String(tpl.provider_voice_name || tpl.title || '').replace(/^\[GLOBAL\]\s*/i, '').trim();
  const headers = {
    Authorization: `Bearer ${awajToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  let sentCount = 0;
  let failedCount = 0;
  let lastError = '';

  const chunkSize = 400;
  for (let i = 0; i < uniquePhones.length; i += chunkSize) {
    const chunk = uniquePhones.slice(i, i + chunkSize);
    const requestId = crypto.randomUUID();
    let batchOk = false;
    let batchErr = '';

    try {
      if (rawVoiceKey) {
        const stdRes = await fetch(`${AWAJ_BASE_URL}/broadcasts`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            request_id: requestId,
            sender: senderNum,
            phone_numbers: chunk,
            voice: rawVoiceKey,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const stdData = await stdRes.json().catch(() => ({}));
        if (stdRes.ok) {
          batchOk = true;
        } else {
          batchErr = stdData?.message || stdData?.error || `HTTP ${stdRes.status}`;
        }
      }

      if (!batchOk && tpl.file_url && String(tpl.file_url).startsWith('https://')) {
        const directRes = await fetch(`${AWAJ_BASE_URL}/broadcasts/direct`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            request_id: requestId,
            sender: senderNum,
            phone_numbers: chunk,
            voices: [tpl.file_url],
            metadata: { voice_key: rawVoiceKey || tpl.title, source: 'monthly_subscription_reminder' },
          }),
          signal: AbortSignal.timeout(15000),
        });
        const directData = await directRes.json().catch(() => ({}));
        if (directRes.ok) {
          batchOk = true;
        } else {
          batchErr = directData?.message || directData?.error || batchErr || `HTTP ${directRes.status}`;
        }
      }
    } catch (err: any) {
      batchErr = err?.message || 'Awaj API request failed';
    }

    if (batchOk) {
      sentCount += chunk.length;
    } else {
      failedCount += chunk.length;
      lastError = batchErr || 'Awaj ভয়েস ব্রডকাস্ট ব্যর্থ হয়েছে।';
    }
  }

  return {
    ok: sentCount > 0 || failedCount === 0,
    sentCount,
    failedCount,
    voiceTitle: tpl.title,
    error: failedCount > 0 ? lastError : undefined,
  };
}

async function fetchActiveRootInstitutions(supabase: any): Promise<any[]> {
  // Avoid SQL .neq() on nullable columns (status, is_super_admin) because NULL <> X evaluates false in Postgres
  const { data, error } = await supabase
    .from('institutions')
    .select('id, name, phone, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
    .eq('is_active', true)
    .limit(5000);

  if (error) throw error;

  return (data || []).filter((inst: any) => {
    if (!inst) return false;
    if (inst.is_super_admin === true) return false;
    if (inst.institution_type === 'system' || inst.name === 'SYSTEM_GLOBAL_INTERNAL') return false;
    if (String(inst.status || '').toLowerCase() === 'suspended') return false;
    const cfg = parseInstitutionConfig(inst.config_json);
    if (cfg.parent_institution_id) return false;
    return true;
  });
}

export async function enforceUnpaidAutoDeactivation(
  supabase: any,
  options: {
    force?: boolean;
    dryRun?: boolean;
    targetMonth?: string;
    institutionId?: string;
  } = {}
): Promise<{
  month: string;
  month_label_bn: string;
  dhaka_day: number;
  today_dhaka: string;
  checked: number;
  unpaid_count: number;
  deactivated: number;
  child_deactivated: number;
  skipped_reason?: string;
  message: string;
  details: Array<{
    institutionId: string;
    institutionName: string;
    action: string;
    status: 'deactivated' | 'dry_run' | 'failed';
    reason?: string;
  }>;
}> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const currentMonth =
    options.targetMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(options.targetMonth)
      ? options.targetMonth
      : getDhakaMonthKey(now);
  const dhakaDay = getDhakaDayOfMonth(now);
  const monthLabelBn = formatMonthReadable(currentMonth, 'bn');
  const dryRun = options.dryRun === true;
  const force = options.force === true;

  if (!force && dhakaDay < 16) {
    return {
      month: currentMonth,
      month_label_bn: monthLabelBn,
      dhaka_day: dhakaDay,
      today_dhaka: todayDateStr,
      checked: 0,
      unpaid_count: 0,
      deactivated: 0,
      child_deactivated: 0,
      skipped_reason: 'before_16th',
      message: `আজ ঢাকা ${toBanglaDigits(dhakaDay)} তারিখ — ১৬ তারিখের আগে স্বয়ংক্রিয় ডিঅ্যাক্টিভেশন চালানো হয় না।`,
      details: [],
    };
  }

  // Fetch all non-system institutions in one query (avoiding SQL .neq on nullable columns)
  const { data: allInsts, error: fetchErr } = await supabase
    .from('institutions')
    .select('id, name, phone, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
    .limit(5000);

  if (fetchErr) throw fetchErr;

  const validInsts = (allInsts || []).filter((inst: any) => {
    if (!inst) return false;
    if (inst.is_super_admin === true) return false;
    if (inst.institution_type === 'system' || inst.name === 'SYSTEM_GLOBAL_INTERNAL') return false;
    return true;
  });

  const instById = new Map<string, any>();
  const childrenByParentId = new Map<string, any[]>();
  const rootInsts: any[] = [];

  for (const inst of validInsts) {
    instById.set(inst.id, inst);
    const cfg = parseInstitutionConfig(inst.config_json);
    const parentId = cfg.parent_institution_id ? String(cfg.parent_institution_id).trim() : '';
    if (parentId) {
      const list = childrenByParentId.get(parentId) || [];
      list.push(inst);
      childrenByParentId.set(parentId, list);
    } else {
      rootInsts.push(inst);
    }
  }

  const activeRoots = rootInsts.filter((inst: any) => {
    if (!inst.is_active) return false;
    if (String(inst.status || '').toLowerCase() === 'suspended') return false;
    if (options.institutionId && inst.id !== options.institutionId) return false;
    return true;
  });

  const unpaidRoots = activeRoots.filter((inst: any) => {
    if (isUnexpiredTrialInstitution(inst, todayDateStr)) return false;
    if (isInstitutionPaidForMonth(inst, currentMonth)) return false;
    return true;
  });

  const nowIso = now.toISOString();
  let deactivated = 0;
  let childDeactivated = 0;
  const deactivatedBranchIds = new Set<string>();
  const details: Array<{
    institutionId: string;
    institutionName: string;
    action: string;
    status: 'deactivated' | 'dry_run' | 'failed';
    reason?: string;
  }> = [];

  for (const inst of unpaidRoots) {
    if (dryRun) {
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        action: 'auto_deactivate_16th',
        status: 'dry_run',
        reason: `Would set is_active=false for ${currentMonth} without altering subscription_end`,
      });
      continue;
    }

    const cfg = parseInstitutionConfig(inst.config_json);
    const nextCfg = {
      ...cfg,
      auto_deactivated_month: currentMonth,
      auto_deactivated_at: nowIso,
    };

    // IMPORTANT: NEVER modify subscription_end here
    const { error: deactErr } = await supabase
      .from('institutions')
      .update({ is_active: false, config_json: nextCfg })
      .eq('id', inst.id);

    if (deactErr) {
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        action: 'auto_deactivate_16th',
        status: 'failed',
        reason: deactErr.message || 'Update failed',
      });
      continue;
    }

    deactivated += 1;
    details.push({
      institutionId: inst.id,
      institutionName: inst.name || '',
      action: 'auto_deactivate_16th',
      status: 'deactivated',
    });

    const childBranches = childrenByParentId.get(inst.id) || [];
    for (const branch of childBranches) {
      if (!branch.is_active) continue;
      const bCfg = parseInstitutionConfig(branch.config_json);
      // Respect per-branch explicit manual activation or payment if ever set
      if (isInstitutionPaidForMonth(branch, currentMonth)) continue;
      const { error: bErr } = await supabase
        .from('institutions')
        .update({
          is_active: false,
          config_json: {
            ...bCfg,
            auto_deactivated_month: currentMonth,
            auto_deactivated_at: nowIso,
          },
        })
        .eq('id', branch.id);
      if (!bErr) {
        childDeactivated += 1;
        deactivatedBranchIds.add(branch.id);
      }
    }
  }

  // Also sweep any still-active child branch whose parent root institution is already inactive & unpaid
  if (!dryRun && !options.institutionId) {
    for (const [parentId, branches] of childrenByParentId.entries()) {
      const parentInst = instById.get(parentId);
      if (!parentInst || parentInst.is_active) continue;
      if (isUnexpiredTrialInstitution(parentInst, todayDateStr)) continue;
      if (isInstitutionPaidForMonth(parentInst, currentMonth)) continue;

      for (const branch of branches) {
        if (!branch.is_active || deactivatedBranchIds.has(branch.id)) continue;
        if (isUnexpiredTrialInstitution(branch, todayDateStr)) continue;
        if (isInstitutionPaidForMonth(branch, currentMonth)) continue;

        const bCfg = parseInstitutionConfig(branch.config_json);
        const { error: bErr } = await supabase
          .from('institutions')
          .update({
            is_active: false,
            config_json: {
              ...bCfg,
              auto_deactivated_month: currentMonth,
              auto_deactivated_at: nowIso,
            },
          })
          .eq('id', branch.id);
        if (!bErr) {
          childDeactivated += 1;
          deactivatedBranchIds.add(branch.id);
        }
      }
    }
  }

  const totalDeactivated = deactivated + childDeactivated;
  const message = dryRun
    ? `${monthLabelBn} মাসের জন্য ${toBanglaDigits(unpaidRoots.length)}টি বকেয়া প্রতিষ্ঠান বন্ধের জন্য চিহ্নিত হয়েছে (Dry Run)।`
    : totalDeactivated > 0
      ? `${monthLabelBn} মাসের ${toBanglaDigits(deactivated)}টি বকেয়া মূল প্রতিষ্ঠান${childDeactivated > 0 ? ` ও ${toBanglaDigits(childDeactivated)}টি শাখা` : ''} ডিঅ্যাক্টিভ করা হয়েছে।`
      : `${monthLabelBn} মাসে ডিঅ্যাক্টিভ করার মতো কোনো নতুন সক্রিয় বকেয়া প্রতিষ্ঠান পাওয়া যায়নি।`;

  return {
    month: currentMonth,
    month_label_bn: monthLabelBn,
    dhaka_day: dhakaDay,
    today_dhaka: todayDateStr,
    checked: activeRoots.length,
    unpaid_count: unpaidRoots.length,
    deactivated,
    child_deactivated: childDeactivated,
    message,
    details,
  };
}

export async function reactivateAutoDeactivatedInstitutions(supabase: any): Promise<{
  reactivated: number;
  message: string;
}> {
  const todayDateStr = getDhakaTodayDateStr();
  const { data: inactiveInsts, error } = await supabase
    .from('institutions')
    .select('id, name, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
    .eq('is_active', false)
    .limit(5000);

  if (error) throw error;

  let reactivated = 0;
  for (const inst of inactiveInsts || []) {
    if (!inst) continue;
    if (inst.is_super_admin === true) continue;
    if (inst.institution_type === 'system' || inst.name === 'SYSTEM_GLOBAL_INTERNAL') continue;
    if (String(inst.status || '').toLowerCase() === 'suspended') continue;

    // Never re-enable expired trial accounts when turning off monthly deactivation mode
    if (String(inst.status || '').toLowerCase() === 'trial' && !isUnexpiredTrialInstitution(inst, todayDateStr)) {
      continue;
    }

    const cfg = parseInstitutionConfig(inst.config_json);
    if (cfg.branch_manually_disabled === true) continue;

    const nextCfg = { ...cfg };
    delete nextCfg.auto_deactivated_month;
    delete nextCfg.auto_deactivated_at;

    const { error: updErr } = await supabase
      .from('institutions')
      .update({ is_active: true, config_json: nextCfg })
      .eq('id', inst.id);

    if (!updErr) {
      reactivated += 1;
    }
  }

  return {
    reactivated,
    message:
      reactivated > 0
        ? `অটো-ডিঅ্যাক্টিভেশন মোড বন্ধ করা হয়েছে এবং ${toBanglaDigits(reactivated)}টি প্রতিষ্ঠান পুনরায় সক্রিয় করা হয়েছে।`
        : 'অটো-ডিঅ্যাক্টিভেশন মোড বন্ধ করা হয়েছে।',
  };
}

export async function checkAndEnforceSingleInstitutionBillingLock(
  supabase: any,
  institutionId: string,
  sysSettings: any
): Promise<{
  locked: boolean;
  reason?: string;
  month: string;
  dhaka_day: number;
  auto_deactivate_enabled: boolean;
}> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const currentMonth = getDhakaMonthKey(now);
  const dhakaDay = getDhakaDayOfMonth(now);

  const effectiveConfig = await getEffectiveSubscriptionReminderConfig(supabase, sysSettings);
  const autoDeactivateEnabled = effectiveConfig.auto_deactivate_on_16th === true;

  if (!autoDeactivateEnabled || dhakaDay < 16) {
    return {
      locked: false,
      month: currentMonth,
      dhaka_day: dhakaDay,
      auto_deactivate_enabled: autoDeactivateEnabled,
    };
  }

  const { data: inst, error: instErr } = await supabase
    .from('institutions')
    .select('id, name, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
    .eq('id', institutionId)
    .maybeSingle();

  if (instErr || !inst) {
    return {
      locked: false,
      month: currentMonth,
      dhaka_day: dhakaDay,
      auto_deactivate_enabled: autoDeactivateEnabled,
    };
  }

  if (inst.is_super_admin === true || inst.institution_type === 'system' || inst.name === 'SYSTEM_GLOBAL_INTERNAL') {
    return {
      locked: false,
      month: currentMonth,
      dhaka_day: dhakaDay,
      auto_deactivate_enabled: autoDeactivateEnabled,
    };
  }

  const instCfg = parseInstitutionConfig(inst.config_json);
  const parentId = instCfg.parent_institution_id ? String(instCfg.parent_institution_id).trim() : '';

  let rootInst = inst;
  if (parentId) {
    const { data: parentRow } = await supabase
      .from('institutions')
      .select('id, name, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
      .eq('id', parentId)
      .maybeSingle();
    if (parentRow) {
      rootInst = parentRow;
    }
  }

  // Respect active trials & paid/manually-activated/valid-subscription_end status on either root or branch
  if (
    isUnexpiredTrialInstitution(rootInst, todayDateStr) ||
    isUnexpiredTrialInstitution(inst, todayDateStr) ||
    isInstitutionPaidForMonth(rootInst, currentMonth) ||
    isInstitutionPaidForMonth(inst, currentMonth)
  ) {
    return {
      locked: false,
      month: currentMonth,
      dhaka_day: dhakaDay,
      auto_deactivate_enabled: autoDeactivateEnabled,
    };
  }

  // Confirmed unpaid on 16th+ with auto-deactivation enabled: persist is_active=false on root + branches
  await enforceUnpaidAutoDeactivation(supabase, {
    force: false,
    targetMonth: currentMonth,
    institutionId: rootInst.id,
  });

  // Also ensure the current branch itself is marked inactive if parent was already inactive
  if (parentId && inst.is_active) {
    const nowIso = now.toISOString();
    await supabase
      .from('institutions')
      .update({
        is_active: false,
        config_json: {
          ...instCfg,
          auto_deactivated_month: currentMonth,
          auto_deactivated_at: nowIso,
        },
      })
      .eq('id', inst.id);
  }

  return {
    locked: true,
    reason: 'unpaid_monthly_16th',
    month: currentMonth,
    dhaka_day: dhakaDay,
    auto_deactivate_enabled: autoDeactivateEnabled,
  };
}

export async function listUnpaidRootInstitutionsForMonth(
  supabase: any,
  targetMonth?: string
): Promise<{
  month: string;
  dhaka_day: number;
  today_dhaka: string;
  deadline_date: string;
  deadline_bn: string;
  month_label_bn: string;
  checked: number;
  items: MonthlyUnpaidInstitutionItem[];
}> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const monthKey = targetMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)
    ? targetMonth
    : getDhakaMonthKey(now);
  const dhakaDay = getDhakaDayOfMonth(now);
  const deadlineDate = `${monthKey}-15`;
  const deadlineBn = formatDateStrReadable(deadlineDate, 'bn');
  const monthLabelBn = formatMonthReadable(monthKey, 'bn');

  const rootInsts = await fetchActiveRootInstitutions(supabase);
  const items: MonthlyUnpaidInstitutionItem[] = [];

  for (const inst of rootInsts) {
    if (isUnexpiredTrialInstitution(inst, todayDateStr)) continue;
    if (isInstitutionPaidForMonth(inst, monthKey)) continue;

    const cfg = parseInstitutionConfig(inst.config_json);
    const subCfg = parseInstitutionConfig(cfg.subscription);
    const info = getDhakaExpiryInfo(inst, 'madrasah_admin', now);
    const sentAll = cfg.sub_reminder_sent && typeof cfg.sub_reminder_sent === 'object' ? cfg.sub_reminder_sent : {};
    const sentMonth = sentAll[monthKey] && typeof sentAll[monthKey] === 'object' ? sentAll[monthKey] : {};

    items.push({
      id: inst.id,
      name: String(inst.name || '').trim(),
      phone: String(inst.phone || '').trim(),
      normalized_phone: normalizeBdMobile01(inst.phone),
      status: String(inst.status || 'active'),
      package_name: info.packageName,
      package_rate: info.packageRate,
      subscription_type: info.subscriptionType,
      subscription_end: inst.subscription_end || null,
      subscription_end_bn: info.formattedExpiryBn || formatDateStrReadable(info.expiryDateStr, 'bn'),
      paid_months: extractPaidMonths(inst),
      manual_activation_month: String(cfg.manual_activation_month || subCfg.manual_activation_month || '').trim() || null,
      sent_flags: {
        sms_12: Boolean(sentMonth.sms_12),
        sms_14: Boolean(sentMonth.sms_14),
        voice_12: Boolean(sentMonth.voice_12),
        voice_14: Boolean(sentMonth.voice_14),
      },
    });
  }

  items.sort((a, b) => a.name.localeCompare(b.name));

  return {
    month: monthKey,
    dhaka_day: dhakaDay,
    today_dhaka: todayDateStr,
    deadline_date: deadlineDate,
    deadline_bn: deadlineBn,
    month_label_bn: monthLabelBn,
    checked: rootInsts.length,
    items,
  };
}

export async function runMonthlySubscriptionReminders(
  supabase: any,
  sysSettings: any,
  options: {
    trigger: 'cron' | 'manual';
    channel?: 'sms' | 'voice' | 'both';
    forceSendNow?: boolean;
    dryRun?: boolean;
    runAutoDeactivate?: boolean;
    voiceTemplateIdOverride?: string | null;
    smsTemplateOverride?: string;
    institutionId?: string;
  } = { trigger: 'cron' }
): Promise<{
  month: string;
  dhaka_day: number;
  today_dhaka: string;
  checked: number;
  unpaid_count: number;
  sms_sent: number;
  sms_failed: number;
  voice_sent: number;
  voice_failed: number;
  deactivated: number;
  skipped: number;
  message: string;
  details: Array<{
    institutionId: string;
    institutionName: string;
    action: string;
    status: 'sent' | 'skipped' | 'failed' | 'deactivated' | 'dry_run';
    reason?: string;
  }>;
}> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const currentMonth = getDhakaMonthKey(now);
  const dhakaDay = getDhakaDayOfMonth(now);
  const monthLabelBn = formatMonthReadable(currentMonth, 'bn');
  const deadlineBn = formatDateStrReadable(`${currentMonth}-15`, 'bn');

  const config = await getEffectiveSubscriptionReminderConfig(supabase, sysSettings);
  const requestedChannel = options.channel || 'both';
  const forceSendNow = options.forceSendNow === true;
  const dryRun = options.dryRun === true;

  const smsTemplateBn =
    options.smsTemplateOverride && options.smsTemplateOverride.trim().length > 0
      ? options.smsTemplateOverride.trim()
      : config.sms.template_bn;
  const effectiveVoiceTplId =
    options.voiceTemplateIdOverride !== undefined
      ? options.voiceTemplateIdOverride
      : config.voice.voice_template_id;

  const shouldRunSms =
    (requestedChannel === 'sms' || requestedChannel === 'both') &&
    (forceSendNow ||
      (config.sms.enabled &&
        ((dhakaDay === 12 && config.sms.remind_3d_before) ||
          (dhakaDay === 14 && config.sms.remind_1d_before))));

  const shouldRunVoice =
    (requestedChannel === 'voice' || requestedChannel === 'both') &&
    Boolean(effectiveVoiceTplId) &&
    (forceSendNow ||
      (config.voice.enabled &&
        ((dhakaDay === 12 && config.voice.remind_3d_before) ||
          (dhakaDay === 14 && config.voice.remind_1d_before))));

  const shouldAutoDeactivate =
    ((options.trigger === 'cron' && config.auto_deactivate_on_16th === true) ||
      options.runAutoDeactivate === true) &&
    dhakaDay >= 16;

  const rootInsts = await fetchActiveRootInstitutions(supabase);
  const unpaidInsts = rootInsts.filter((inst: any) => {
    if (options.institutionId && inst.id !== options.institutionId) return false;
    if (isUnexpiredTrialInstitution(inst, todayDateStr)) return false;
    if (isInstitutionPaidForMonth(inst, currentMonth)) return false;
    return true;
  });

  let smsSent = 0;
  let smsFailed = 0;
  let voiceSent = 0;
  let voiceFailed = 0;
  let deactivated = 0;
  let skipped = 0;
  const details: Array<{
    institutionId: string;
    institutionName: string;
    action: string;
    status: 'sent' | 'skipped' | 'failed' | 'deactivated' | 'dry_run';
    reason?: string;
  }> = [];

  const updatedCfgCache = new Map<string, Record<string, any>>();
  const getWorkingCfg = (inst: any): Record<string, any> => {
    if (!updatedCfgCache.has(inst.id)) {
      updatedCfgCache.set(inst.id, parseInstitutionConfig(inst.config_json));
    }
    return updatedCfgCache.get(inst.id)!;
  };

  // 1) SMS Channel
  if (shouldRunSms) {
    const milestoneKey = dhakaDay === 12 ? 'sms_12' : dhakaDay === 14 ? 'sms_14' : null;
    for (const inst of unpaidInsts) {
      const cfg = getWorkingCfg(inst);
      const sentAll = cfg.sub_reminder_sent && typeof cfg.sub_reminder_sent === 'object' ? { ...cfg.sub_reminder_sent } : {};
      const sentMonth = sentAll[currentMonth] && typeof sentAll[currentMonth] === 'object' ? { ...sentAll[currentMonth] } : {};

      if (!forceSendNow && milestoneKey && sentMonth[milestoneKey]) {
        skipped += 1;
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: milestoneKey,
          status: 'skipped',
          reason: 'Already sent for this milestone',
        });
        continue;
      }

      const cleanPhone = normalizeBdMobile01(inst.phone);
      if (!cleanPhone) {
        smsFailed += 1;
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: 'sms',
          status: 'failed',
          reason: 'Invalid or missing phone number',
        });
        continue;
      }

      const messageText = renderMonthlyReminderMessage(smsTemplateBn, {
        institutionName: inst.name || '',
        monthLabelBn,
        deadlineBn,
      });

      if (dryRun) {
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: 'sms',
          status: 'dry_run',
          reason: messageText,
        });
        continue;
      }

      const smsRes = await sendSystemSubscriptionSms(sysSettings, cleanPhone, messageText);
      if (!smsRes.ok) {
        smsFailed += 1;
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: 'sms',
          status: 'failed',
          reason: smsRes.error || 'SMS gateway error',
        });
        continue;
      }

      const nowIso = new Date().toISOString();
      if (milestoneKey) sentMonth[milestoneKey] = true;
      sentMonth.last_sms_at = nowIso;
      sentAll[currentMonth] = sentMonth;

      const nextCfg = { ...cfg, sub_reminder_sent: sentAll };
      updatedCfgCache.set(inst.id, nextCfg);
      // Update idempotency stamp ONLY — NEVER alter sms_balance or subscription_end
      await supabase.from('institutions').update({ config_json: nextCfg }).eq('id', inst.id);

      smsSent += 1;
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        action: milestoneKey || 'sms_manual',
        status: 'sent',
      });
    }
  }

  // 2) Voice Call Channel (Awaj Digital)
  if (shouldRunVoice && effectiveVoiceTplId) {
    const voiceMilestoneKey = dhakaDay === 12 ? 'voice_12' : dhakaDay === 14 ? 'voice_14' : null;
    const eligibleForVoice: Array<{ inst: any; phone: string }> = [];

    for (const inst of unpaidInsts) {
      const cfg = getWorkingCfg(inst);
      const sentAll = cfg.sub_reminder_sent && typeof cfg.sub_reminder_sent === 'object' ? { ...cfg.sub_reminder_sent } : {};
      const sentMonth = sentAll[currentMonth] && typeof sentAll[currentMonth] === 'object' ? { ...sentAll[currentMonth] } : {};

      if (!forceSendNow && voiceMilestoneKey && sentMonth[voiceMilestoneKey]) {
        skipped += 1;
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: voiceMilestoneKey,
          status: 'skipped',
          reason: 'Voice reminder already sent for this milestone',
        });
        continue;
      }

      const cleanPhone = normalizeBdMobile01(inst.phone);
      if (!cleanPhone) {
        voiceFailed += 1;
        details.push({
          institutionId: inst.id,
          institutionName: inst.name || '',
          action: 'voice',
          status: 'failed',
          reason: 'Invalid or missing phone number',
        });
        continue;
      }

      eligibleForVoice.push({ inst, phone: cleanPhone });
    }

    if (eligibleForVoice.length > 0) {
      if (dryRun) {
        for (const item of eligibleForVoice) {
          details.push({
            institutionId: item.inst.id,
            institutionName: item.inst.name || '',
            action: 'voice',
            status: 'dry_run',
            reason: `Would call ${item.phone} with voice template ${effectiveVoiceTplId}`,
          });
        }
      } else {
        const voiceRes = await sendMonthlyVoiceReminder(
          supabase,
          effectiveVoiceTplId,
          eligibleForVoice.map((e) => e.phone)
        );
        if (voiceRes.ok && voiceRes.sentCount > 0) {
          voiceSent += eligibleForVoice.length;
          const nowIso = new Date().toISOString();
          for (const item of eligibleForVoice) {
            const cfg = getWorkingCfg(item.inst);
            const sentAll = cfg.sub_reminder_sent && typeof cfg.sub_reminder_sent === 'object' ? { ...cfg.sub_reminder_sent } : {};
            const sentMonth = sentAll[currentMonth] && typeof sentAll[currentMonth] === 'object' ? { ...sentAll[currentMonth] } : {};
            if (voiceMilestoneKey) sentMonth[voiceMilestoneKey] = true;
            sentMonth.last_voice_at = nowIso;
            sentAll[currentMonth] = sentMonth;

            const nextCfg = { ...cfg, sub_reminder_sent: sentAll };
            updatedCfgCache.set(item.inst.id, nextCfg);
            // Update idempotency stamp ONLY — NEVER deduct balance or alter subscription_end
            await supabase.from('institutions').update({ config_json: nextCfg }).eq('id', item.inst.id);
            details.push({
              institutionId: item.inst.id,
              institutionName: item.inst.name || '',
              action: voiceMilestoneKey || 'voice_manual',
              status: 'sent',
            });
          }
        } else {
          voiceFailed += eligibleForVoice.length;
          for (const item of eligibleForVoice) {
            details.push({
              institutionId: item.inst.id,
              institutionName: item.inst.name || '',
              action: 'voice',
              status: 'failed',
              reason: voiceRes.error || 'Voice broadcast failed',
            });
          }
        }
      }
    }
  }

  // 3) Auto-Deactivate Unpaid Accounts on 16th+ (Cron or Explicit Admin Run)
  if (shouldAutoDeactivate) {
    const deactRes = await enforceUnpaidAutoDeactivation(supabase, {
      force: false,
      dryRun,
      targetMonth: currentMonth,
      institutionId: options.institutionId,
    });
    deactivated += deactRes.deactivated;
    for (const d of deactRes.details) {
      details.push(d);
    }
  }

  const summaryParts: string[] = [
    `মাস: ${monthLabelBn}`,
    `বকেয়া: ${toBanglaDigits(unpaidInsts.length)}টি`,
  ];
  if (shouldRunSms || smsSent > 0 || smsFailed > 0) {
    summaryParts.push(`SMS পাঠানো: ${toBanglaDigits(smsSent)}, ব্যর্থ: ${toBanglaDigits(smsFailed)}`);
  }
  if (shouldRunVoice || voiceSent > 0 || voiceFailed > 0) {
    summaryParts.push(`ভয়েস কল: ${toBanglaDigits(voiceSent)}, ব্যর্থ: ${toBanglaDigits(voiceFailed)}`);
  }
  if (deactivated > 0) {
    summaryParts.push(`অটো-বন্ধ (১৬+): ${toBanglaDigits(deactivated)}`);
  }
  if (!shouldRunSms && !shouldRunVoice && !shouldAutoDeactivate) {
    summaryParts.push(`আজ ঢাকা ${toBanglaDigits(dhakaDay)} তারিখ — কোনো নির্ধারিত অ্যাকশন চালু নেই`);
  }
  const summaryMessage = summaryParts.join(' · ');

  if (!dryRun) {
    const runAt = new Date().toISOString();
    const existingProviderCfg =
      sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
        ? sysSettings.sms_provider_config
        : {};
    const nextReminderConfig: SubscriptionReminderConfig = {
      ...config,
      last_cron_run_at: runAt,
      last_cron_summary: {
        run_at: runAt,
        trigger: options.trigger,
        month: currentMonth,
        dhaka_day: dhakaDay,
        checked: rootInsts.length,
        unpaid_count: unpaidInsts.length,
        sms_sent: smsSent,
        sms_failed: smsFailed,
        voice_sent: voiceSent,
        voice_failed: voiceFailed,
        deactivated,
        skipped,
        message: summaryMessage,
      },
    };

    await supabase
      .from('system_settings')
      .update({
        sms_provider_config: {
          ...existingProviderCfg,
          subscription_reminder_config: nextReminderConfig,
        },
      })
      .eq('id', SYSTEM_SETTINGS_ID);
  }

  return {
    month: currentMonth,
    dhaka_day: dhakaDay,
    today_dhaka: todayDateStr,
    checked: rootInsts.length,
    unpaid_count: unpaidInsts.length,
    sms_sent: smsSent,
    sms_failed: smsFailed,
    voice_sent: voiceSent,
    voice_failed: voiceFailed,
    deactivated,
    skipped,
    message: summaryMessage,
    details,
  };
}

export async function listExpiringRootInstitutions(
  supabase: any,
  maxDays = 7
): Promise<{ todayDateStr: string; items: ExpiringInstitutionItem[] }> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const rootInsts = await fetchActiveRootInstitutions(supabase);
  const items: ExpiringInstitutionItem[] = [];

  for (const inst of rootInsts) {
    const info = getDhakaExpiryInfo(inst, 'madrasah_admin', now);
    if (
      !info.isRootAdminAccount ||
      !info.expiryDateStr ||
      info.daysRemaining === null ||
      info.daysRemaining < 0 ||
      info.daysRemaining > maxDays
    ) {
      continue;
    }

    const cfg = parseInstitutionConfig(inst.config_json);
    const currentMilestoneKey = `${info.expiryDateStr}:${info.daysRemaining}d`;
    const lastKey = cfg.last_expiry_reminder_key ? String(cfg.last_expiry_reminder_key) : null;

    items.push({
      id: inst.id,
      name: String(inst.name || '').trim(),
      phone: String(inst.phone || '').trim(),
      normalized_phone: normalizeBdMobile01(inst.phone),
      status: String(inst.status || 'active'),
      package_name: info.packageName,
      subscription_type: info.subscriptionType,
      expiry_date: info.expiryDateStr,
      expiry_date_bn: info.formattedExpiryBn || formatDateStrReadable(info.expiryDateStr, 'bn'),
      days_remaining: info.daysRemaining,
      last_expiry_reminder_key: lastKey,
      last_expiry_reminder_at: cfg.last_expiry_reminder_at ? String(cfg.last_expiry_reminder_at) : null,
      last_manual_expiry_sms_at: cfg.last_manual_expiry_sms_at ? String(cfg.last_manual_expiry_sms_at) : null,
      milestone_sent: lastKey === currentMilestoneKey,
    });
  }

  items.sort((a, b) => {
    if (a.days_remaining !== b.days_remaining) return a.days_remaining - b.days_remaining;
    return a.name.localeCompare(b.name);
  });

  return { todayDateStr, items };
}

export async function sendManualSubscriptionExpirySms(
  supabase: any,
  sysSettings: any,
  institutionId: string,
  customMessage?: string
): Promise<{ ok: boolean; institutionName: string; phone: string; provider?: string | null; error?: string }> {
  const { data: inst, error: fetchErr } = await supabase
    .from('institutions')
    .select('id, name, phone, status, is_active, is_super_admin, institution_type, created_at, subscription_end, config_json')
    .eq('id', institutionId)
    .maybeSingle();

  if (fetchErr || !inst) {
    return { ok: false, institutionName: '', phone: '', error: 'প্রতিষ্ঠান পাওয়া যায়নি।' };
  }

  const info = getDhakaExpiryInfo(inst, 'madrasah_admin');
  const reminderSettings = getSubscriptionReminderSettings(sysSettings);
  const cleanPhone = normalizeBdMobile01(inst.phone);
  if (!cleanPhone) {
    return {
      ok: false,
      institutionName: inst.name || '',
      phone: inst.phone || '',
      error: 'প্রতিষ্ঠানের সঠিক ১১ সংখ্যার মোবাইল নম্বর পাওয়া যায়নি।',
    };
  }

  const msgText =
    customMessage && customMessage.trim().length > 0
      ? customMessage.trim()
      : renderSubscriptionExpiryMessage(reminderSettings.template_text, {
          institutionName: inst.name || '',
          daysRemaining: Math.max(0, info.daysRemaining ?? 0),
          expiryDateBn: info.formattedExpiryBn,
        });

  const smsRes = await sendSystemSubscriptionSms(sysSettings, cleanPhone, msgText);
  if (!smsRes.ok) {
    return {
      ok: false,
      institutionName: inst.name || '',
      phone: cleanPhone,
      provider: smsRes.provider,
      error: smsRes.error || 'SMS পাঠানো যায়নি।',
    };
  }

  const cfg = parseInstitutionConfig(inst.config_json);
  const nowIso = new Date().toISOString();
  const updatedCfg = {
    ...cfg,
    last_manual_expiry_sms_at: nowIso,
    ...(info.expiryDateStr && info.daysRemaining !== null && info.daysRemaining >= 0
      ? {
          last_expiry_reminder_key: `${info.expiryDateStr}:${info.daysRemaining}d`,
          last_expiry_reminder_at: nowIso,
        }
      : {}),
  };

  await supabase.from('institutions').update({ config_json: updatedCfg }).eq('id', inst.id);

  return {
    ok: true,
    institutionName: inst.name || '',
    phone: cleanPhone,
    provider: smsRes.provider,
  };
}

export async function runSubscriptionExpiryReminders(
  supabase: any,
  sysSettings: any,
  options: { trigger: 'cron' | 'manual'; dryRun?: boolean } = { trigger: 'cron' }
): Promise<{
  skipped_disabled: boolean;
  today_dhaka: string;
  checked: number;
  matched: number;
  sent: number;
  skipped: number;
  failed: number;
  details: Array<{
    institutionId: string;
    institutionName: string;
    daysRemaining: number;
    expiryDate: string;
    status: 'sent' | 'skipped' | 'failed' | 'dry_run';
    reason?: string;
  }>;
  message: string;
}> {
  const now = new Date();
  const todayDateStr = getDhakaTodayDateStr(now);
  const settings = getSubscriptionReminderSettings(sysSettings);

  if (!settings.enabled && options.trigger === 'cron') {
    return {
      skipped_disabled: true,
      today_dhaka: todayDateStr,
      checked: 0,
      matched: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      details: [],
      message: 'অটো সাবস্ক্রিপশন রিমাইন্ডার বন্ধ রয়েছে।',
    };
  }

  const rootInsts = await fetchActiveRootInstitutions(supabase);
  const targetDays = new Set<number>([3, 1]);
  if (settings.include_day_zero) {
    targetDays.add(0);
  }

  let matched = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const details: Array<{
    institutionId: string;
    institutionName: string;
    daysRemaining: number;
    expiryDate: string;
    status: 'sent' | 'skipped' | 'failed' | 'dry_run';
    reason?: string;
  }> = [];

  for (const inst of rootInsts) {
    const info = getDhakaExpiryInfo(inst, 'madrasah_admin', now);
    if (!info.expiryDateStr || info.daysRemaining === null || !targetDays.has(info.daysRemaining)) {
      continue;
    }
    matched += 1;

    const cfg = parseInstitutionConfig(inst.config_json);
    const milestoneKey = `${info.expiryDateStr}:${info.daysRemaining}d`;

    if (cfg.last_expiry_reminder_key === milestoneKey) {
      skipped += 1;
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        daysRemaining: info.daysRemaining,
        expiryDate: info.expiryDateStr,
        status: 'skipped',
        reason: 'Already sent for this milestone',
      });
      continue;
    }

    const cleanPhone = normalizeBdMobile01(inst.phone);
    if (!cleanPhone) {
      failed += 1;
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        daysRemaining: info.daysRemaining,
        expiryDate: info.expiryDateStr,
        status: 'failed',
        reason: 'Invalid or missing institution phone number',
      });
      continue;
    }

    const messageText = renderSubscriptionExpiryMessage(settings.template_text, {
      institutionName: inst.name || '',
      daysRemaining: info.daysRemaining,
      expiryDateBn: info.formattedExpiryBn,
    });

    if (options.dryRun) {
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        daysRemaining: info.daysRemaining,
        expiryDate: info.expiryDateStr,
        status: 'dry_run',
        reason: messageText,
      });
      continue;
    }

    const smsRes = await sendSystemSubscriptionSms(sysSettings, cleanPhone, messageText);
    if (!smsRes.ok) {
      failed += 1;
      details.push({
        institutionId: inst.id,
        institutionName: inst.name || '',
        daysRemaining: info.daysRemaining,
        expiryDate: info.expiryDateStr,
        status: 'failed',
        reason: smsRes.error || 'SMS dispatch failed',
      });
      continue;
    }

    const nowIso = new Date().toISOString();
    const updatedCfg = {
      ...cfg,
      last_expiry_reminder_key: milestoneKey,
      last_expiry_reminder_at: nowIso,
    };

    // Update idempotency stamp WITHOUT modifying sms_balance
    await supabase.from('institutions').update({ config_json: updatedCfg }).eq('id', inst.id);

    sent += 1;
    details.push({
      institutionId: inst.id,
      institutionName: inst.name || '',
      daysRemaining: info.daysRemaining,
      expiryDate: info.expiryDateStr,
      status: 'sent',
    });
  }

  const summaryMessage = `পরীক্ষিত: ${rootInsts.length}, মিল পাওয়া গেছে: ${matched}, পাঠানো হয়েছে: ${sent}, পূর্বেই পাঠানো: ${skipped}, ব্যর্থ: ${failed}`;

  if (!options.dryRun) {
    const runAt = new Date().toISOString();
    const existingProviderCfg =
      sysSettings?.sms_provider_config && typeof sysSettings.sms_provider_config === 'object'
        ? sysSettings.sms_provider_config
        : {};
    const existingSubReminderCfg =
      existingProviderCfg.subscription_expiry_reminders &&
      typeof existingProviderCfg.subscription_expiry_reminders === 'object'
        ? existingProviderCfg.subscription_expiry_reminders
        : {};

    await supabase
      .from('system_settings')
      .update({
        sms_provider_config: {
          ...existingProviderCfg,
          subscription_expiry_reminders: {
            ...settings,
            ...existingSubReminderCfg,
            enabled: settings.enabled,
            include_day_zero: settings.include_day_zero,
            template_text: settings.template_text,
            last_cron_run_at: runAt,
            last_cron_summary: {
              run_at: runAt,
              trigger: options.trigger,
              checked: rootInsts.length,
              matched,
              sent,
              skipped,
              failed,
              message: summaryMessage,
            },
          },
        },
      })
      .eq('id', '00000000-0000-0000-0000-000000000001');
  }

  return {
    skipped_disabled: false,
    today_dhaka: todayDateStr,
    checked: rootInsts.length,
    matched,
    sent,
    skipped,
    failed,
    details,
    message: summaryMessage,
  };
}
