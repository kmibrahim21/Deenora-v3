import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  BellRing,
  Calendar,
  Clock,
  MessageSquare,
  PhoneCall,
  Layers,
  Save,
  Play,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Sparkles,
  RefreshCw,
  Info,
} from 'lucide-react';
import { Institution, Language, FeeReminderSchedule } from '../../types';
import { supabase, getAuthHeaders } from 'supabase';
import { toLocaleDigits, formatConsolidatedMonth } from '../pdf/ConsolidatedBranchPdfTemplate';

export const DEFAULT_AUTO_FEE_SMS_TEMPLATE =
  'প্রিয় অভিভাবক, {student_name} ({class}) এর {month} মাসের বকেয়া ফি {due_amount} টাকা অনুগ্রহ করে দ্রুত পরিশোধ করুন। - {institution_name}';

const SHORTCODES = [
  { code: '{student_name}', labelBn: 'শিক্ষার্থীর নাম', labelEn: 'Student Name' },
  { code: '{class}', labelBn: 'শ্রেণি', labelEn: 'Class' },
  { code: '{due_amount}', labelBn: 'বকেয়া টাকা', labelEn: 'Due Amount' },
  { code: '{month}', labelBn: 'মাস', labelEn: 'Month' },
  { code: '{institution_name}', labelBn: 'প্রতিষ্ঠানের নাম', labelEn: 'Institution' },
  { code: '{roll}', labelBn: 'রোল', labelEn: 'Roll' },
];

const SEND_TIME_OPTIONS = [
  { value: '09:00', labelBn: 'সকাল ৯:০০ (ঢাকা)', labelEn: '09:00 AM (Dhaka)' },
  { value: '10:00', labelBn: 'সকাল ১০:০০ (ঢাকা - অটো ক্রন)', labelEn: '10:00 AM (Dhaka - Auto Cron)' },
  { value: '11:00', labelBn: 'সকাল ১১:০০ (ঢাকা)', labelEn: '11:00 AM (Dhaka)' },
  { value: '15:00', labelBn: 'বিকেল ৩:০০ (ঢাকা)', labelEn: '03:00 PM (Dhaka)' },
  { value: '18:00', labelBn: 'সন্ধ্যা ৬:০০ (ঢাকা)', labelEn: '06:00 PM (Dhaka)' },
];

interface VoiceTemplateOption {
  id: string;
  title?: string;
  provider_voice_name?: string;
  admin_status?: string;
  provider_status?: string;
}

interface PreviewResult {
  month: string;
  eligibleStudents: number;
  uniquePhones: number;
  smsPartsNeeded: number;
  smsBalanceAvailable: number;
  hasEnoughSmsBalance: boolean;
  estimatedVoiceCost: number;
  voiceBalanceAvailable: number;
  hasEnoughVoiceBalance: boolean;
  sampleStudents: { student_name: string; class_name: string; balance_due: number }[];
}

export function extractFeeReminderSchedule(madrasah: Institution | null): FeeReminderSchedule {
  let cfg: any = madrasah?.config_json || {};
  if (typeof cfg === 'string') {
    try {
      cfg = JSON.parse(cfg) || {};
    } catch {
      cfg = {};
    }
  }
  const raw = cfg?.fee_reminder_schedule || {};
  return {
    enabled: Boolean(raw.enabled),
    day_of_month: Math.min(28, Math.max(1, Math.floor(Number(raw.day_of_month) || 10))),
    send_time_dhaka: String(raw.send_time_dhaka || '10:00'),
    channel: ['sms', 'voice', 'both'].includes(String(raw.channel)) ? raw.channel : 'sms',
    min_due_amount: Math.max(0, Number(raw.min_due_amount ?? 100) || 0),
    sms_template_text: String(raw.sms_template_text || DEFAULT_AUTO_FEE_SMS_TEMPLATE),
    voice_template_id: raw.voice_template_id || null,
    last_run_month: raw.last_run_month || null,
    last_run_at: raw.last_run_at || null,
    last_run_status: raw.last_run_status || null,
    last_run_summary: raw.last_run_summary || null,
  };
}

function getSmsPartsCount(text: string): { chars: number; parts: number; isUnicode: boolean } {
  const clean = (text || '').trim();
  const isUnicode = /[^\x00-\x7F]/.test(clean);
  const chars = clean.length;
  if (chars === 0) return { chars: 0, parts: 0, isUnicode };
  const parts = isUnicode
    ? chars <= 70
      ? 1
      : Math.ceil(chars / 67)
    : chars <= 160
    ? 1
    : Math.ceil(chars / 153);
  return { chars, parts, isUnicode };
}

interface AutoFeeReminderSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  institutionId: string;
  madrasah: Institution | null;
  lang: Language;
  onSaved?: (nextSchedule: FeeReminderSchedule) => void;
}

export const AutoFeeReminderSettingsModal: React.FC<AutoFeeReminderSettingsModalProps> = ({
  isOpen,
  onClose,
  institutionId,
  madrasah,
  lang,
  onSaved,
}) => {
  const isBn = lang === 'bn';
  const isDark = madrasah?.theme === 'dark';

  const [schedule, setSchedule] = useState<FeeReminderSchedule>(() =>
    extractFeeReminderSchedule(madrasah)
  );
  const [voiceTemplates, setVoiceTemplates] = useState<VoiceTemplateOption[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewResult | null>(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Load latest schedule from DB on open so last_run_summary is always up to date
  const fetchLatestConfigAndVoices = useCallback(async () => {
    if (!institutionId) return;
    setError('');
    setLoadingVoices(true);
    try {
      const [{ data: instRow }, { data: localVoices }] = await Promise.all([
        supabase.from('institutions').select('config_json').eq('id', institutionId).maybeSingle(),
        supabase
          .from('voice_templates')
          .select('id, title, provider_voice_name, admin_status, provider_status')
          .eq('institution_id', institutionId),
      ]);

      if (instRow?.config_json) {
        const mergedInst = { ...(madrasah || {}), config_json: instRow.config_json } as Institution;
        setSchedule(extractFeeReminderSchedule(mergedInst));
      } else {
        setSchedule(extractFeeReminderSchedule(madrasah));
      }

      let resolvedVoices: VoiceTemplateOption[] = Array.isArray(localVoices) ? localVoices : [];
      if (resolvedVoices.length === 0) {
        try {
          const headers = await getAuthHeaders();
          const res = await fetch(
            `/api/awaj?action=templates&institution_id=${encodeURIComponent(institutionId)}`,
            { headers }
          );
          if (res.ok) {
            const json = await res.json();
            if (Array.isArray(json?.templates)) {
              resolvedVoices = json.templates;
            }
          }
        } catch {
          // Non-fatal fallback
        }
      }

      const approvedVoices = resolvedVoices.filter((v) => {
        const st = String(v.admin_status || v.provider_status || 'approved').toLowerCase();
        return st !== 'rejected' && st !== 'pending';
      });
      setVoiceTemplates(approvedVoices);
    } catch (err) {
      console.warn('AutoFeeReminder load warning:', err);
    } finally {
      setLoadingVoices(false);
    }
  }, [institutionId, madrasah]);

  useEffect(() => {
    if (isOpen) {
      setPreviewData(null);
      setSuccessMsg('');
      setError('');
      fetchLatestConfigAndVoices();
    }
  }, [isOpen, fetchLatestConfigAndVoices]);

  const smsLengthInfo = useMemo(
    () => getSmsPartsCount(schedule.sms_template_text),
    [schedule.sms_template_text]
  );

  const sampleRenderedSms = useMemo(() => {
    const instName = madrasah?.name || (isBn ? 'আপনার প্রতিষ্ঠান' : 'Your Institution');
    const nowMonth = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    const monthLabel = formatConsolidatedMonth(nowMonth, 'bn');
    return (schedule.sms_template_text || DEFAULT_AUTO_FEE_SMS_TEMPLATE)
      .replace(/\{student_name\}/gi, 'আবদুল্লাহ আল মামুন')
      .replace(/\{class_name\}/gi, 'পঞ্চম শ্রেণি')
      .replace(/\{class\}/gi, 'পঞ্চম শ্রেণি')
      .replace(/\{due_amount\}/gi, '1500')
      .replace(/\{month\}/gi, monthLabel)
      .replace(/\{roll\}/gi, '১২')
      .replace(/\{institution_name\}/gi, instName);
  }, [schedule.sms_template_text, madrasah?.name, isBn]);

  const insertShortcode = (code: string) => {
    setSchedule((prev) => ({
      ...prev,
      sms_template_text: `${prev.sms_template_text}${prev.sms_template_text.endsWith(' ') ? '' : ' '}${code}`,
    }));
  };

  const persistSchedule = async (silent = false): Promise<FeeReminderSchedule | null> => {
    if (!institutionId) return null;

    const cleanDay = Math.min(28, Math.max(1, Math.floor(Number(schedule.day_of_month) || 10)));
    const cleanMinDue = Math.max(0, Math.floor(Number(schedule.min_due_amount) || 0));
    const cleanTemplate = (schedule.sms_template_text || '').trim() || DEFAULT_AUTO_FEE_SMS_TEMPLATE;

    if ((schedule.channel === 'voice' || schedule.channel === 'both') && !schedule.voice_template_id) {
      setError(
        isBn
          ? 'ভয়েস কল চ্যানেলের জন্য একটি অনুমোদিত Awaj ভয়েস টেমপ্লেট নির্বাচন করুন।'
          : 'Please select an approved Awaj voice template for the voice channel.'
      );
      return null;
    }

    if (!silent) {
      setSaving(true);
      setError('');
      setSuccessMsg('');
    }

    try {
      // Fetch latest config_json first so we never overwrite unrelated settings
      const { data: latestInst } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', institutionId)
        .maybeSingle();

      let currentCfg: Record<string, any> = {};
      const rawCfg = latestInst?.config_json ?? madrasah?.config_json;
      if (typeof rawCfg === 'string') {
        try {
          currentCfg = JSON.parse(rawCfg) || {};
        } catch {
          currentCfg = {};
        }
      } else if (rawCfg && typeof rawCfg === 'object') {
        currentCfg = { ...rawCfg };
      }

      const nextSchedule: FeeReminderSchedule = {
        ...(currentCfg.fee_reminder_schedule || {}),
        enabled: schedule.enabled,
        day_of_month: cleanDay,
        send_time_dhaka: schedule.send_time_dhaka || '10:00',
        channel: schedule.channel,
        min_due_amount: cleanMinDue,
        sms_template_text: cleanTemplate,
        voice_template_id: schedule.voice_template_id || null,
      };

      const nextConfigJson = {
        ...currentCfg,
        fee_reminder_schedule: nextSchedule,
      };

      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update-settings',
          institutionId,
          config_json: nextConfigJson,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(
          data?.error ||
            (isBn ? 'সেটিংস সেভ করা যায়নি।' : 'Failed to save reminder schedule.')
        );
      }

      setSchedule(nextSchedule);
      onSaved?.(nextSchedule);
      if (!silent) {
        setSuccessMsg(
          isBn
            ? 'অটো রিমাইন্ডার সেটিংস সফলভাবে সংরক্ষণ করা হয়েছে।'
            : 'Auto reminder schedule saved successfully.'
        );
      }
      return nextSchedule;
    } catch (err: any) {
      setError(err?.message || (isBn ? 'সেটিংস সংরক্ষণে ত্রুটি হয়েছে।' : 'Failed to save settings.'));
      return null;
    } finally {
      if (!silent) setSaving(false);
    }
  };

  const handlePreviewRun = async () => {
    setError('');
    setSuccessMsg('');
    setPreviewLoading(true);
    try {
      const saved = await persistSchedule(true);
      if (!saved) {
        setPreviewLoading(false);
        return;
      }

      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=run-fee-reminders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          institutionId,
          dryRun: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(
          json?.error || (isBn ? 'প্রিভিউ লোড করা যায়নি।' : 'Failed to preview reminder run.')
        );
      }
      setPreviewData(json.result as PreviewResult);
    } catch (err: any) {
      setError(err?.message || (isBn ? 'প্রিভিউ লোড করতে সমস্যা হয়েছে।' : 'Preview failed.'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmManualRun = async () => {
    setError('');
    setSuccessMsg('');
    setRunningNow(true);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=run-fee-reminders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          institutionId,
          dryRun: false,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(
          json?.error || (isBn ? 'রিমাইন্ডার পাঠানো যায়নি।' : 'Failed to execute reminders.')
        );
      }

      const updatedSchedule = json.result?.schedule as FeeReminderSchedule | undefined;
      const summary = json.result?.summary;
      if (updatedSchedule) {
        setSchedule(updatedSchedule);
        onSaved?.(updatedSchedule);
      }
      setPreviewData(null);

      if (summary?.status === 'insufficient_balance' || summary?.status === 'failed') {
        setError(summary.message);
      } else {
        setSuccessMsg(
          summary?.message ||
            (isBn ? 'রিমাইন্ডার সম্পন্ন হয়েছে।' : 'Fee reminder run completed.')
        );
      }
    } catch (err: any) {
      setError(err?.message || (isBn ? 'রিমাইন্ডার চালাতে সমস্যা হয়েছে।' : 'Manual run failed.'));
    } finally {
      setRunningNow(false);
    }
  };

  if (!isOpen) return null;

  const summary = schedule.last_run_summary;
  const needsVoice = schedule.channel === 'voice' || schedule.channel === 'both';
  const needsSms = schedule.channel === 'sms' || schedule.channel === 'both';

  const statusBadge = (() => {
    const st = schedule.last_run_status || summary?.status;
    if (!st) return null;
    if (st === 'success') {
      return {
        label: isBn ? 'সফল' : 'Success',
        cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
      };
    }
    if (st === 'insufficient_balance') {
      return {
        label: isBn ? 'ব্যালেন্স অপর্যাপ্ত' : 'Low Balance',
        cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    }
    if (st === 'no_due_students') {
      return {
        label: isBn ? 'বকেয়া নেই' : 'No Dues',
        cls: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
      };
    }
    if (st === 'partial') {
      return {
        label: isBn ? 'আংশিক সফল' : 'Partial',
        cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    }
    return {
      label: isBn ? 'ব্যর্থ' : 'Failed',
      cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    };
  })();

  return createPortal(
    <div
      className="fixed inset-0 z-[9997] bg-slate-950/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200 font-noto"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-2xl h-[93dvh] sm:h-auto sm:max-h-[90dvh] rounded-t-[2rem] sm:rounded-[2.25rem] border shadow-2xl flex flex-col overflow-hidden ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-5 sm:px-7 py-4 sm:py-5 border-b flex items-center justify-between gap-3 shrink-0 ${
            isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50/70 border-slate-200/80'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25 shrink-0">
              <BellRing size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black tracking-tight truncate">
                {isBn ? 'অটো রিমাইন্ডার সেটিংস (Auto Due Reminder)' : 'Automated Monthly Due-Fee Reminder'}
              </h3>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400 truncate">
                {isBn
                  ? 'প্রতি মাসের নির্দিষ্ট তারিখে বকেয়া শিক্ষার্থীদের অভিভাবকদের স্বয়ংক্রিয় SMS / ভয়েস কল পাঠান'
                  : 'Automatically send SMS or Awaj voice reminders to guardians with unpaid fees every month'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
              isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-start gap-2.5">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 text-xs font-bold flex items-start gap-2.5">
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Master Toggle */}
          <div
            className={`p-4 rounded-2xl border flex items-center justify-between gap-4 ${
              schedule.enabled
                ? isDark
                  ? 'bg-emerald-950/30 border-emerald-500/35'
                  : 'bg-emerald-50/70 border-emerald-200'
                : isDark
                ? 'bg-slate-800/50 border-slate-700'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div>
              <h4 className="text-sm font-black">
                {isBn ? 'অটোমেটিক মাসিক রিমাইন্ডার চালু করুন' : 'Enable Automated Monthly Reminders'}
              </h4>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                {schedule.enabled
                  ? isBn
                    ? `প্রতি মাসের ${toLocaleDigits(schedule.day_of_month, lang)} তারিখে স্বয়ংক্রিয়ভাবে চলবে`
                    : `Scheduled to run automatically on day ${schedule.day_of_month} of every month`
                  : isBn
                  ? 'বর্তমানে অটো রিমাইন্ডার বন্ধ রয়েছে'
                  : 'Automated reminders are currently paused'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={schedule.enabled}
              onClick={() => setSchedule((prev) => ({ ...prev, enabled: !prev.enabled }))}
              className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${
                schedule.enabled ? 'bg-emerald-600' : isDark ? 'bg-slate-700' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                  schedule.enabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Schedule Day, Time & Min Due */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Calendar size={13} className="text-blue-500" />
                <span>{isBn ? 'মাসের তারিখ (১-২৮)' : 'Day of Month (1-28)'}</span>
              </label>
              <select
                value={schedule.day_of_month}
                onChange={(e) =>
                  setSchedule((prev) => ({ ...prev, day_of_month: Number(e.target.value) || 10 }))
                }
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none tabular-nums ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500'
                }`}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {isBn ? `প্রতি মাসের ${toLocaleDigits(d, lang)} তারিখ` : `Day ${d} of every month`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Clock size={13} className="text-indigo-500" />
                <span>{isBn ? 'পাঠানোর সময় (ঢাকা)' : 'Time Window (Dhaka)'}</span>
              </label>
              <select
                value={schedule.send_time_dhaka}
                onChange={(e) => setSchedule((prev) => ({ ...prev, send_time_dhaka: e.target.value }))}
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500'
                }`}
              >
                {SEND_TIME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isBn ? opt.labelBn : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Sparkles size={13} className="text-amber-500" />
                <span>{isBn ? 'ন্যূনতম বকেয়া (৳)' : 'Min Due Amount (BDT)'}</span>
              </label>
              <input
                type="number"
                min={0}
                step={10}
                value={schedule.min_due_amount}
                onChange={(e) =>
                  setSchedule((prev) => ({
                    ...prev,
                    min_due_amount: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none tabular-nums ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500'
                }`}
              />
            </div>
          </div>

          {/* Channel Selector */}
          <div className="space-y-2">
            <label className="text-[11px] font-black text-slate-500 dark:text-slate-400">
              {isBn ? 'রিমাইন্ডার চ্যানেল নির্বাচন করুন' : 'Notification Channel'}
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {[
                {
                  id: 'sms' as const,
                  label: isBn ? 'শুধু SMS' : 'SMS Only',
                  icon: MessageSquare,
                },
                {
                  id: 'voice' as const,
                  label: isBn ? 'Awaj ভয়েস কল' : 'Awaj Voice',
                  icon: PhoneCall,
                },
                {
                  id: 'both' as const,
                  label: isBn ? 'SMS + ভয়েস উভয়ই' : 'SMS + Voice',
                  icon: Layers,
                },
              ].map((ch) => {
                const Icon = ch.icon;
                const active = schedule.channel === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setSchedule((prev) => ({ ...prev, channel: ch.id }))}
                    className={`p-3 rounded-2xl border text-xs font-black flex flex-col sm:flex-row items-center justify-center gap-2 transition-all active:scale-95 ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/25'
                        : isDark
                        ? 'bg-slate-800/70 border-slate-700 text-slate-300 hover:bg-slate-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon size={16} />
                    <span>{ch.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* SMS Template Editor */}
          {needsSms && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400">
                  {isBn ? 'SMS মেসেজ টেমপ্লেট (বাংলা / ইংরেজি)' : 'SMS Message Template'}
                </label>
                <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                  {toLocaleDigits(smsLengthInfo.chars, lang)} {isBn ? 'অক্ষর' : 'chars'} •{' '}
                  {toLocaleDigits(smsLengthInfo.parts, lang)} {isBn ? 'পার্ট SMS' : 'SMS part(s)'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SHORTCODES.map((sc) => (
                  <button
                    key={sc.code}
                    type="button"
                    onClick={() => insertShortcode(sc.code)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-colors ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-blue-300 hover:bg-blue-600 hover:text-white'
                        : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-600 hover:text-white'
                    }`}
                  >
                    + {sc.code} <span className="opacity-70 font-bold">({isBn ? sc.labelBn : sc.labelEn})</span>
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={schedule.sms_template_text}
                onChange={(e) =>
                  setSchedule((prev) => ({ ...prev, sms_template_text: e.target.value }))
                }
                placeholder={DEFAULT_AUTO_FEE_SMS_TEMPLATE}
                className={`w-full p-3.5 rounded-2xl border text-xs font-bold leading-relaxed outline-none resize-none ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500'
                }`}
              />

              <div
                className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                  isDark
                    ? 'bg-slate-800/40 border-slate-700/70 text-slate-300'
                    : 'bg-blue-50/40 border-blue-100 text-slate-600'
                }`}
              >
                <span className="font-black text-blue-600 dark:text-blue-400 mr-1.5">
                  {isBn ? 'নমুনা প্রিভিউ:' : 'Preview:'}
                </span>
                {sampleRenderedSms}
              </div>
            </div>
          )}

          {/* Awaj Voice Template Selector */}
          {needsVoice && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <PhoneCall size={13} className="text-emerald-500" />
                  <span>{isBn ? 'অনুমোদিত Awaj ভয়েস টেমপ্লেট' : 'Approved Awaj Voice Template'}</span>
                </label>
                {loadingVoices && <Loader2 size={14} className="animate-spin text-blue-500" />}
              </div>

              {voiceTemplates.length === 0 ? (
                <div
                  className={`p-3.5 rounded-2xl border border-dashed text-xs font-bold flex items-center gap-2.5 ${
                    isDark
                      ? 'bg-slate-800/40 border-slate-700 text-slate-400'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  <Info size={16} className="text-amber-500 shrink-0" />
                  <span>
                    {isBn
                      ? 'কোনো অনুমোদিত ভয়েস টেমপ্লেট পাওয়া যায়নি। প্রথমে ভয়েস ব্রডকাস্ট মেনু থেকে অডিও টেমপ্লেট আপলোড ও অনুমোদন করুন।'
                      : 'No approved voice templates found. Upload and approve a voice template in Voice Broadcast first.'}
                  </span>
                </div>
              ) : (
                <select
                  value={schedule.voice_template_id || ''}
                  onChange={(e) =>
                    setSchedule((prev) => ({
                      ...prev,
                      voice_template_id: e.target.value || null,
                    }))
                  }
                  className={`w-full h-11 px-3.5 rounded-xl border text-xs font-black outline-none ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500'
                      : 'bg-slate-50 border-slate-200 text-slate-800 focus:border-blue-500'
                  }`}
                >
                  <option value="">{isBn ? '-- ভয়েস টেমপ্লেট নির্বাচন করুন --' : '-- Select Voice Template --'}</option>
                  {voiceTemplates.map((vt) => (
                    <option key={vt.id} value={vt.id}>
                      {vt.title || vt.provider_voice_name || vt.id}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Last Run Summary Box */}
          {(schedule.last_run_month || summary) && (
            <div
              className={`p-4 rounded-2xl border space-y-2 ${
                isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-black">
                  {isBn ? 'সর্বশেষ অটো/ম্যানুয়াল রানের তথ্য' : 'Last Execution Summary'}
                </span>
                {statusBadge && (
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${statusBadge.cls}`}>
                    {statusBadge.label}
                  </span>
                )}
              </div>

              {summary?.message && (
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300 leading-relaxed">
                  {summary.message}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-slate-400 tabular-nums pt-1">
                {schedule.last_run_month && (
                  <span>
                    {isBn ? 'সর্বশেষ মাস: ' : 'Last Month: '}
                    <strong className="text-slate-600 dark:text-slate-200">
                      {formatConsolidatedMonth(schedule.last_run_month, lang)}
                    </strong>
                  </span>
                )}
                {summary && (
                  <>
                    <span>
                      {isBn ? 'বকেয়া শিক্ষার্থী: ' : 'Due Students: '}
                      <strong>{toLocaleDigits(summary.eligible_students, lang)}</strong>
                    </span>
                    {summary.sms_sent > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        SMS: {toLocaleDigits(summary.sms_sent, lang)}
                      </span>
                    )}
                    {summary.voice_sent > 0 && (
                      <span className="text-blue-600 dark:text-blue-400">
                        {isBn ? 'ভয়েস: ' : 'Voice: '}
                        {toLocaleDigits(summary.voice_sent, lang)} (৳{toLocaleDigits(summary.voice_cost, lang)})
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Inline Dry-Run Preview & Confirmation Box */}
          {previewData && (
            <div
              className={`p-4 rounded-2xl border-2 space-y-3 animate-in zoom-in-95 duration-200 ${
                isDark
                  ? 'bg-indigo-950/40 border-indigo-500/40'
                  : 'bg-indigo-50/80 border-indigo-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-black text-indigo-700 dark:text-indigo-300 flex items-center gap-2">
                  <Play size={15} />
                  <span>
                    {isBn
                      ? `টেস্ট রান প্রিভিউ (${formatConsolidatedMonth(previewData.month, lang)})`
                      : `Manual Run Preview (${formatConsolidatedMonth(previewData.month, lang)})`}
                  </span>
                </h4>
                <button
                  type="button"
                  onClick={() => setPreviewData(null)}
                  className="text-xs font-bold text-slate-400 hover:text-slate-600"
                >
                  {isBn ? 'বাতিল' : 'Dismiss'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div className={`p-2.5 rounded-xl ${isDark ? 'bg-slate-900/70' : 'bg-white'}`}>
                  <div className="text-[10px] font-bold text-slate-400">{isBn ? 'প্রাপ্য শিক্ষার্থী' : 'Eligible Students'}</div>
                  <div className="text-base font-black text-blue-600 dark:text-blue-400">
                    {toLocaleDigits(previewData.eligibleStudents, lang)} {isBn ? 'জন' : ''}
                  </div>
                </div>

                {needsSms && (
                  <div className={`p-2.5 rounded-xl ${isDark ? 'bg-slate-900/70' : 'bg-white'}`}>
                    <div className="text-[10px] font-bold text-slate-400">{isBn ? 'SMS প্রয়োজন / আছে' : 'SMS Needed / Avail'}</div>
                    <div
                      className={`text-sm font-black ${
                        previewData.hasEnoughSmsBalance ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {toLocaleDigits(previewData.smsPartsNeeded, lang)} / {toLocaleDigits(previewData.smsBalanceAvailable, lang)}
                    </div>
                  </div>
                )}

                {needsVoice && (
                  <div className={`p-2.5 rounded-xl ${isDark ? 'bg-slate-900/70' : 'bg-white'}`}>
                    <div className="text-[10px] font-bold text-slate-400">{isBn ? 'ভয়েস খরচ / ব্যালেন্স' : 'Voice Cost / Bal'}</div>
                    <div
                      className={`text-sm font-black ${
                        previewData.hasEnoughVoiceBalance ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      ৳{toLocaleDigits(previewData.estimatedVoiceCost, lang)} / ৳{toLocaleDigits(previewData.voiceBalanceAvailable.toFixed(0), lang)}
                    </div>
                  </div>
                )}
              </div>

              {previewData.eligibleStudents === 0 ? (
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  {isBn
                    ? 'বর্তমান মাসে এই সীমার উপরে কোনো বকেয়া শিক্ষার্থী পাওয়া যায়নি।'
                    : 'No students meet the minimum due threshold for the current month.'}
                </p>
              ) : (
                <>
                  {((needsSms && !previewData.hasEnoughSmsBalance) ||
                    (needsVoice && !previewData.hasEnoughVoiceBalance)) && (
                    <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-bold flex items-center gap-2">
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>
                        {isBn
                          ? 'সতর্কতা: পর্যাপ্ত ব্যালেন্স না থাকায় কম ব্যালেন্স চ্যানেলটি স্বয়ংক্রিয়ভাবে স্কিপ হবে।'
                          : 'Warning: Any channel with insufficient balance will be skipped safely.'}
                      </span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleConfirmManualRun}
                    disabled={runningNow}
                    className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 shadow-md transition-all active:scale-95"
                  >
                    {runningNow ? <Loader2 size={16} className="animate-spin" /> : <Play size={15} />}
                    <span>
                      {isBn
                        ? `নিশ্চিত করে ${toLocaleDigits(previewData.eligibleStudents, lang)} জনকে এখনই পাঠান`
                        : `Confirm & Send to ${previewData.eligibleStudents} Guardians Now`}
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className={`px-5 sm:px-7 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0 ${
            isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50/70 border-slate-200/80'
          }`}
        >
          <button
            type="button"
            onClick={handlePreviewRun}
            disabled={previewLoading || runningNow || saving}
            className={`h-11 px-4 rounded-xl border text-xs font-black flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 ${
              isDark
                ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/25'
                : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
            }`}
          >
            {previewLoading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            <span>{isBn ? 'এখনই টেস্ট রান করুন (Run Now)' : 'Test / Run Now'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className={`flex-1 sm:flex-none h-11 px-5 rounded-xl text-xs font-black transition-all active:scale-95 ${
                isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              {isBn ? 'বন্ধ করুন' : 'Close'}
            </button>
            <button
              type="button"
              onClick={() => persistSchedule(false)}
              disabled={saving || runningNow}
              className="flex-1 sm:flex-none h-11 px-6 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25 transition-all active:scale-95"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              <span>{isBn ? 'সেটিংস সেভ করুন' : 'Save Schedule'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
