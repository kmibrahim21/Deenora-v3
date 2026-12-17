import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  MessageSquare,
  Pause,
  PhoneCall,
  Play,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldAlert,
  Volume2,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../supabase';
import { Language, SubscriptionReminderConfig } from '../types';
import { toBanglaDigits } from '../utils/subscriptionUtils';

export interface MonthlyUnpaidRow {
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

interface VoiceTemplateOption {
  id: string;
  title: string;
  file_url?: string | null;
  provider_voice_name?: string | null;
  duration?: number | null;
  institution_id?: string | null;
}

interface SubscriptionReminderControlModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  isDark: boolean;
  onUnpaidCountChange?: (count: number) => void;
}

const DEFAULT_CONFIG: SubscriptionReminderConfig = {
  sms: {
    enabled: true,
    remind_3d_before: true,
    remind_1d_before: true,
    template_bn:
      'সম্মানিত এডমিন, "{institution_name}" এর {month} মাসের সফটওয়্যার সাবস্ক্রিপশন ফি পরিশোধের শেষ তারিখ {deadline} (১৫ তারিখ)। ১৬ তারিখে অ্যাকাউন্ট বন্ধ হওয়ার আগে দ্রুত পরিশোধ করুন। ধন্যবাদ - Deenora',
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

const SubscriptionReminderControlModal: React.FC<SubscriptionReminderControlModalProps> = ({
  isOpen,
  onClose,
  lang,
  isDark,
  onUnpaidCountChange,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingBulkSms, setSendingBulkSms] = useState(false);
  const [sendingBulkVoice, setSendingBulkVoice] = useState(false);
  const [confirmBlast, setConfirmBlast] = useState<'sms' | 'voice' | null>(null);
  const [sendingSingleId, setSendingSingleId] = useState<string | null>(null);
  const [enforcingDeactivation, setEnforcingDeactivation] = useState(false);
  const [confirmDeactivateNow, setConfirmDeactivateNow] = useState(false);

  const [config, setConfig] = useState<SubscriptionReminderConfig>(DEFAULT_CONFIG);
  const [unpaidList, setUnpaidList] = useState<MonthlyUnpaidRow[]>([]);
  const [voiceTemplates, setVoiceTemplates] = useState<VoiceTemplateOption[]>([]);
  const [monthLabelBn, setMonthLabelBn] = useState('');
  const [deadlineBn, setDeadlineBn] = useState('১৫ তারিখ');
  const [dhakaDay, setDhakaDay] = useState<number>(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [playingPreview, setPlayingPreview] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const stopPreviewAudio = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
      previewAudioRef.current = null;
    }
    setPlayingPreview(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopPreviewAudio();
      setConfirmBlast(null);
      setConfirmDeactivateNow(false);
    }
    return () => {
      stopPreviewAudio();
    };
  }, [isOpen]);

  const loadData = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=get-subscription-reminder-config', {
        method: 'GET',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'কনফিগারেশন লোড করা যায়নি।');
      }

      if (json.config) setConfig(json.config);
      const rows = Array.isArray(json.unpaid) ? json.unpaid : [];
      setUnpaidList(rows);
      if (onUnpaidCountChange) onUnpaidCountChange(rows.length);
      setVoiceTemplates(Array.isArray(json.voice_templates) ? json.voice_templates : []);
      setMonthLabelBn(String(json.month_label_bn || json.month || ''));
      setDeadlineBn(String(json.deadline_bn || '১৫ তারিখ'));
      setDhakaDay(Number(json.dhaka_day || 1));
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'রিমাইন্ডার তথ্য লোড করতে সমস্যা হয়েছে।',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  const selectedVoiceTpl = useMemo(
    () => voiceTemplates.find((v) => v.id === config.voice.voice_template_id) || null,
    [voiceTemplates, config.voice.voice_template_id]
  );

  const toggleVoicePreview = () => {
    if (playingPreview) {
      stopPreviewAudio();
      return;
    }
    const rawUrl = String(selectedVoiceTpl?.file_url || '').trim();
    if (!rawUrl) {
      setFeedback({ type: 'error', text: 'নির্বাচিত ভয়েস টেমপ্লেটের অডিও ফাইল পাওয়া যায়নি।' });
      return;
    }
    const playUrl = rawUrl.startsWith('https://')
      ? `/api/system/proxy-audio?url=${encodeURIComponent(rawUrl)}`
      : rawUrl;
    const audio = new Audio(playUrl);
    previewAudioRef.current = audio;
    setPlayingPreview(true);
    audio.onended = () => setPlayingPreview(false);
    audio.onerror = () => {
      setPlayingPreview(false);
      setFeedback({ type: 'error', text: 'ভয়েস অডিও প্লে করা যায়নি।' });
    };
    audio.play().catch(() => {
      setPlayingPreview(false);
    });
  };

  const handleSaveConfig = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=save-subscription-reminder-config', {
        method: 'POST',
        headers,
        body: JSON.stringify({ config }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'সেটিংস সেভ করা যায়নি।');
      }
      if (json.config) setConfig(json.config);
      const deactMsg = json?.deactivation_result?.message;
      const deactCount =
        Number(json?.deactivation_result?.deactivated || 0) +
        Number(json?.deactivation_result?.child_deactivated || 0);
      setFeedback({
        type: 'success',
        text:
          deactCount > 0 && deactMsg
            ? `সেটিংস সেভ হয়েছে। ${deactMsg}`
            : lang === 'bn'
              ? 'সাবস্ক্রিপশন রিমাইন্ডার সেটিংস সফলভাবে সেভ হয়েছে।'
              : 'Reminder settings saved.',
      });
      if (deactCount > 0) {
        await loadData();
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'সেটিংস সেভ করা যায়নি।',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivateUnpaidNow = async () => {
    setConfirmDeactivateNow(false);
    setEnforcingDeactivation(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=enforce-auto-deactivation', {
        method: 'POST',
        headers,
        body: JSON.stringify({ manual: true, force: false }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'বকেয়া অ্যাকাউন্ট বন্ধ করা যায়নি।');
      }
      setFeedback({
        type: 'success',
        text: json?.result?.message || 'বকেয়া অ্যাকাউন্টসমূহ ডিঅ্যাক্টিভ করা হয়েছে।',
      });
      await loadData();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'বকেয়া অ্যাকাউন্ট বন্ধ করতে সমস্যা হয়েছে।',
      });
    } finally {
      setEnforcingDeactivation(false);
    }
  };

  const handleBlastNow = async (channel: 'sms' | 'voice') => {
    setConfirmBlast(null);
    if (channel === 'sms') setSendingBulkSms(true);
    else setSendingBulkVoice(true);
    setFeedback(null);

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=run-subscription-reminders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channel,
          forceSendNow: true,
          sms_template_bn: config.sms.template_bn,
          voice_template_id: config.voice.voice_template_id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'পাঠানো যায়নি।');
      }
      setFeedback({
        type: 'success',
        text: json?.result?.message || (channel === 'sms' ? 'বকেয়াদের SMS পাঠানো সম্পন্ন।' : 'ভয়েস কল পাঠানো সম্পন্ন।'),
      });
      await loadData();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || (channel === 'sms' ? 'SMS পাঠানো ব্যর্থ হয়েছে।' : 'ভয়েস কল পাঠানো ব্যর্থ হয়েছে।'),
      });
    } finally {
      setSendingBulkSms(false);
      setSendingBulkVoice(false);
    }
  };

  const handleSendSingleSms = async (item: MonthlyUnpaidRow) => {
    if (sendingSingleId) return;
    setSendingSingleId(item.id);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=run-subscription-reminders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channel: 'sms',
          forceSendNow: true,
          institutionId: item.id,
          sms_template_bn: config.sms.template_bn,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'SMS পাঠানো যায়নি।');
      }
      setFeedback({
        type: 'success',
        text: `"${item.name}"-কে চলতি মাসের রিমাইন্ডার SMS পাঠানো হয়েছে (${item.normalized_phone})।`,
      });
      await loadData();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'SMS পাঠানো ব্যর্থ হয়েছে।',
      });
    } finally {
      setSendingSingleId(null);
    }
  };

  const buildWhatsAppLink = (item: MonthlyUnpaidRow): string => {
    if (!item.normalized_phone) return '#';
    const message = `আসসালামু আলাইকুম। "${item.name}" এর ${monthLabelBn || 'চলতি'} মাসের Deenora সফটওয়্যার সাবস্ক্রিপশন ফি পরিশোধের শেষ তারিখ ${deadlineBn} (১৫ তারিখ)। ১৬ তারিখে অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হওয়ার আগে দ্রুত পরিশোধ করার অনুরোধ রইলো। ধন্যবাদ।`;
    return `https://wa.me/88${item.normalized_phone}?text=${encodeURIComponent(message)}`;
  };

  const filteredUnpaid = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unpaidList;
    return unpaidList.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.normalized_phone.includes(q)
    );
  }, [unpaidList, searchQuery]);

  if (!isOpen) return null;

  return createPortal(
    <div className="modal-overlay bg-slate-900/60 backdrop-blur-xl z-[9999] flex items-end sm:items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
      <div
        className={`w-full max-w-4xl rounded-t-[2.25rem] sm:rounded-[2.75rem] border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
          isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-100 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`p-5 sm:p-6 border-b flex items-center justify-between gap-3 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-white'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Bell size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-black font-noto truncate">
                {lang === 'bn'
                  ? 'সাবস্ক্রিপশন পেমেন্ট রিমাইন্ডার কন্ট্রোল (১৫ তারিখ)'
                  : 'Subscription Payment Reminder Control (15th Rule)'}
              </h3>
              <p className="text-[11px] font-bold text-slate-400 font-noto tabular-nums">
                {lang === 'bn'
                  ? `চলতি মাস: ${monthLabelBn || '...'} · আজ ${toBanglaDigits(dhakaDay)} তারিখ · শেষ সময়: ১৫ তারিখ · বকেয়া: ${toBanglaDigits(unpaidList.length)}টি`
                  : `Month: ${monthLabelBn} · Dhaka Day ${dhakaDay} · Deadline: 15th · Unpaid: ${unpaidList.length}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
              title={lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer ${
                isDark ? 'bg-slate-800 text-slate-400 hover:text-white' : 'bg-slate-100 text-slate-500 hover:text-slate-800'
              }`}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar space-y-5 flex-1">
          {feedback && (
            <div
              className={`p-3.5 rounded-2xl border text-xs font-bold font-noto flex items-center justify-between gap-2 ${
                feedback.type === 'success'
                  ? isDark
                    ? 'bg-emerald-950/50 border-emerald-700 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : isDark
                    ? 'bg-rose-950/50 border-rose-700 text-rose-300'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          {loading && unpaidList.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3">
              <Loader2 className="animate-spin text-blue-600" size={30} />
              <p className="text-xs font-bold text-slate-400 font-noto">রিমাইন্ডার কন্ট্রোল লোড হচ্ছে...</p>
            </div>
          ) : (
            <>
              {/* Section A & B Grid on Desktop */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Section A: SMS Reminder Settings */}
                <div
                  className={`p-4 sm:p-5 rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-800/55 border-slate-700' : 'bg-slate-50/90 border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                        <MessageSquare size={18} />
                      </div>
                      <div>
                        <h4 className="text-sm font-black font-noto">SMS রিমাইন্ডার সেটিংস</h4>
                        <p className="text-[10px] font-bold text-slate-400 font-noto">গ্রাহকের ব্যালেন্স কাটবে না</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          sms: { ...prev.sms, enabled: !prev.sms.enabled },
                        }))
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-black font-noto cursor-pointer transition-all ${
                        config.sms.enabled
                          ? 'bg-emerald-600 text-white'
                          : isDark
                            ? 'bg-slate-700 text-slate-300'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {config.sms.enabled ? 'চালু' : 'বন্ধ'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label
                      className={`p-2.5 rounded-xl border flex items-center gap-2 text-xs font-bold font-noto cursor-pointer ${
                        isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={config.sms.remind_3d_before}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            sms: { ...prev.sms, remind_3d_before: e.target.checked },
                          }))
                        }
                        className="rounded accent-blue-600"
                      />
                      <span>১২ তারিখ (৩ দিন আগে)</span>
                    </label>

                    <label
                      className={`p-2.5 rounded-xl border flex items-center gap-2 text-xs font-bold font-noto cursor-pointer ${
                        isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={config.sms.remind_1d_before}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            sms: { ...prev.sms, remind_1d_before: e.target.checked },
                          }))
                        }
                        className="rounded accent-blue-600"
                      />
                      <span>১৪ তারিখ (১ দিন আগে)</span>
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                        বাংলা SMS টেমপ্লেট
                      </label>
                      <div className="flex flex-wrap items-center gap-1">
                        {['{institution_name}', '{month}', '{deadline}'].map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({
                                ...prev,
                                sms: {
                                  ...prev.sms,
                                  template_bn: `${prev.sms.template_bn} ${tag}`.trim(),
                                },
                              }))
                            }
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border cursor-pointer ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-blue-300'
                                : 'bg-white border-slate-200 text-blue-700'
                            }`}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={config.sms.template_bn}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          sms: { ...prev.sms, template_bn: e.target.value },
                        }))
                      }
                      className={`w-full p-3 rounded-2xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                        isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    />
                  </div>

                  {confirmBlast === 'sms' ? (
                    <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700 space-y-2">
                      <p className="text-xs font-black font-noto text-amber-800 dark:text-amber-300">
                        বকেয়া {toBanglaDigits(unpaidList.length)}টি প্রতিষ্ঠানকে এখনই রিমাইন্ডার SMS পাঠাবেন?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleBlastNow('sms')}
                          disabled={sendingBulkSms}
                          className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-black font-noto cursor-pointer"
                        >
                          হ্যাঁ, পাঠান
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBlast(null)}
                          className="px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold font-noto cursor-pointer"
                        >
                          বাতিল
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmBlast('sms')}
                      disabled={sendingBulkSms || unpaidList.length === 0}
                      className="w-full py-2.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-black font-noto flex items-center justify-center gap-2 cursor-pointer transition-all"
                    >
                      {sendingBulkSms ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                      <span>বকেয়াদের এখনই SMS পাঠান ({toBanglaDigits(unpaidList.length)})</span>
                    </button>
                  )}
                </div>

                {/* Section B: Voice Call Reminder Settings */}
                <div
                  className={`p-4 sm:p-5 rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-800/55 border-slate-700' : 'bg-slate-50/90 border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                        <PhoneCall size={18} />
                      </div>
                      <div>
                        <h4 className="text-sm font-black font-noto">ভয়েস কল রিমাইন্ডার সেটিংস</h4>
                        <p className="text-[10px] font-bold text-slate-400 font-noto">Awaj Digital সিস্টেম ব্রডকাস্ট</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          voice: { ...prev.voice, enabled: !prev.voice.enabled },
                        }))
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-black font-noto cursor-pointer transition-all ${
                        config.voice.enabled
                          ? 'bg-emerald-600 text-white'
                          : isDark
                            ? 'bg-slate-700 text-slate-300'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {config.voice.enabled ? 'চালু' : 'বন্ধ'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label
                      className={`p-2.5 rounded-xl border flex items-center gap-2 text-xs font-bold font-noto cursor-pointer ${
                        isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={config.voice.remind_3d_before}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            voice: { ...prev.voice, remind_3d_before: e.target.checked },
                          }))
                        }
                        className="rounded accent-purple-600"
                      />
                      <span>১২ তারিখ (৩ দিন আগে)</span>
                    </label>

                    <label
                      className={`p-2.5 rounded-xl border flex items-center gap-2 text-xs font-bold font-noto cursor-pointer ${
                        isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={config.voice.remind_1d_before}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            voice: { ...prev.voice, remind_1d_before: e.target.checked },
                          }))
                        }
                        className="rounded accent-purple-600"
                      />
                      <span>১৪ তারিখ (১ দিন আগে)</span>
                    </label>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto block">
                      ভয়েস টেমপ্লেট নির্বাচন করুন (গ্লোবাল / সুপার অ্যাডমিন)
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={config.voice.voice_template_id || ''}
                        onChange={(e) => {
                          stopPreviewAudio();
                          const id = e.target.value || null;
                          const matched = voiceTemplates.find((v) => v.id === id);
                          setConfig((prev) => ({
                            ...prev,
                            voice: {
                              ...prev.voice,
                              voice_template_id: id,
                              voice_template_title: matched ? matched.title : null,
                            },
                          }));
                        }}
                        className={`flex-1 px-3 py-2.5 rounded-2xl border text-xs font-bold font-noto outline-none focus:border-purple-500 ${
                          isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                        }`}
                      >
                        <option value="">-- ভয়েস টেমপ্লেট বাছাই করুন --</option>
                        {voiceTemplates.map((vt) => (
                          <option key={vt.id} value={vt.id}>
                            {vt.institution_id === null ? `[গ্লোবাল] ${vt.title}` : vt.title}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={toggleVoicePreview}
                        disabled={!selectedVoiceTpl?.file_url}
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 ${
                          playingPreview
                            ? 'bg-amber-500 border-amber-500 text-white'
                            : isDark
                              ? 'bg-slate-900 border-slate-700 text-purple-300'
                              : 'bg-white border-slate-200 text-purple-600'
                        }`}
                        title={playingPreview ? 'বন্ধ করুন' : 'শুনুন'}
                      >
                        {playingPreview ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
                      </button>
                    </div>
                    {voiceTemplates.length === 0 && (
                      <p className="text-[11px] font-bold text-amber-600 font-noto">
                        কোনো গ্লোবাল ভয়েস পাওয়া যায়নি। সুপার অ্যাকাউন্টের &quot;সবার জন্য ভয়েস টেমপ্লেট&quot; থেকে আপলোড করুন।
                      </p>
                    )}
                  </div>

                  {confirmBlast === 'voice' ? (
                    <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-700 space-y-2">
                      <p className="text-xs font-black font-noto text-purple-900 dark:text-purple-200">
                        বকেয়া {toBanglaDigits(unpaidList.length)}টি প্রতিষ্ঠানকে এখনই &quot;{selectedVoiceTpl?.title || 'নির্বাচিত ভয়েস'}&quot; দিয়ে কল পাঠাবেন?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleBlastNow('voice')}
                          disabled={sendingBulkVoice}
                          className="flex-1 py-2 rounded-xl bg-purple-600 text-white text-xs font-black font-noto cursor-pointer"
                        >
                          হ্যাঁ, কল পাঠান
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBlast(null)}
                          className="px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold font-noto cursor-pointer"
                        >
                          বাতিল
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmBlast('voice')}
                      disabled={sendingBulkVoice || !config.voice.voice_template_id || unpaidList.length === 0}
                      className="w-full py-2.5 px-4 rounded-2xl bg-purple-600 hover:bg-purple-700 disabled:opacity-45 text-white text-xs font-black font-noto flex items-center justify-center gap-2 cursor-pointer transition-all"
                    >
                      {sendingBulkVoice ? <Loader2 size={14} className="animate-spin" /> : <Volume2 size={14} />}
                      <span>বকেয়া প্রতিষ্ঠানদের কাছে এখনই ভয়েস কল পাঠান</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Section C: In-App Banner Settings + Auto Deactivate on 16th */}
              <div
                className={`p-4 sm:p-5 rounded-3xl border space-y-4 ${
                  isDark ? 'bg-slate-800/55 border-slate-700' : 'bg-slate-50/90 border-slate-200/80'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                      <AlertTriangle size={18} />
                    </div>
                    <div>
                      <h4 className="text-sm font-black font-noto">ইন-অ্যাপ রিমাইন্ডার ব্যানার সেটিংস</h4>
                      <p className="text-[10px] font-bold text-slate-400 font-noto">
                        বকেয়া প্রতিষ্ঠানের হোম ও অ্যাকাউন্ট ড্যাশবোর্ডে সতর্কতা ব্যানার
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        in_app: { ...prev.in_app, enabled: !prev.in_app.enabled },
                      }))
                    }
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-black font-noto cursor-pointer transition-all ${
                      config.in_app.enabled
                        ? 'bg-emerald-600 text-white'
                        : isDark
                          ? 'bg-slate-700 text-slate-300'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {config.in_app.enabled ? 'ব্যানার চালু' : 'ব্যানার বন্ধ'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label
                    className={`p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs font-bold font-noto cursor-pointer ${
                      isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                    }`}
                  >
                    <span>১২–১৩ তারিখ (৩ দিন আগে সতর্কতা)</span>
                    <input
                      type="checkbox"
                      checked={config.in_app.show_3_days_before}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          in_app: { ...prev.in_app, show_3_days_before: e.target.checked },
                        }))
                      }
                      className="rounded accent-amber-600"
                    />
                  </label>

                  <label
                    className={`p-3 rounded-2xl border flex items-center justify-between gap-2 text-xs font-bold font-noto cursor-pointer ${
                      isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                    }`}
                  >
                    <span>১৪–১৫ তারিখ (১ দিন আগে জরুরি ব্যানার)</span>
                    <input
                      type="checkbox"
                      checked={config.in_app.show_1_day_before}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          in_app: { ...prev.in_app, show_1_day_before: e.target.checked },
                        }))
                      }
                      className="rounded accent-rose-600"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                      ব্যানার শিরোনাম
                    </label>
                    <input
                      type="text"
                      value={config.in_app.title_bn}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          in_app: { ...prev.in_app, title_bn: e.target.value },
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                        isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                      সতর্কতা মেসেজ
                    </label>
                    <input
                      type="text"
                      value={config.in_app.message_bn}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          in_app: { ...prev.in_app, message_bn: e.target.value },
                        }))
                      }
                      className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                        isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    />
                  </div>
                </div>

                {/* Optional Auto Deactivate on 16th */}
                <div
                  className={`p-3.5 rounded-2xl border space-y-3 ${
                    config.auto_deactivate_on_16th
                      ? isDark
                        ? 'bg-rose-950/35 border-rose-700/60'
                        : 'bg-rose-50 border-rose-200'
                      : isDark
                        ? 'bg-slate-900/50 border-slate-700'
                        : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <ShieldAlert
                        size={18}
                        className={`shrink-0 mt-0.5 ${config.auto_deactivate_on_16th ? 'text-rose-600' : 'text-slate-400'}`}
                      />
                      <div>
                        <p className="text-xs font-black font-noto">১৬ তারিখে স্বয়ংক্রিয় ডিঅ্যাক্টিভেশন</p>
                        <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto">
                          চালু থাকলে ১৫ তারিখের মধ্যে পেমেন্ট না করলে ১৬ তারিখ থেকে বকেয়া অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হয়ে যাবে (Admin Panel-এর Deactivated Mode-এর সাথে সিঙ্ক থাকে এবং subscription_end তারিখ অপরিবর্তিত থাকে)।
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          auto_deactivate_on_16th: !prev.auto_deactivate_on_16th,
                        }))
                      }
                      className={`w-12 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                        config.auto_deactivate_on_16th ? 'bg-rose-600' : isDark ? 'bg-slate-700' : 'bg-slate-300'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                          config.auto_deactivate_on_16th ? 'translate-x-6' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {dhakaDay >= 16 && unpaidList.length > 0 && (
                    <div className="pt-2.5 border-t border-rose-200/60 dark:border-rose-800/40 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-bold text-rose-600 dark:text-rose-300 font-noto">
                        আজ {toBanglaDigits(dhakaDay)} তারিখ — এখনও {toBanglaDigits(unpaidList.length)}টি বকেয়া প্রতিষ্ঠান সক্রিয় আছে।
                      </p>
                      {!confirmDeactivateNow ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeactivateNow(true)}
                          disabled={enforcingDeactivation}
                          className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black font-noto flex items-center gap-1.5 shadow-sm active:scale-95 transition-all disabled:opacity-50"
                        >
                          {enforcingDeactivation ? <Loader2 size={13} className="animate-spin" /> : <ShieldAlert size={13} />}
                          এখনই বকেয়া বন্ধ করুন
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleDeactivateUnpaidNow}
                            disabled={enforcingDeactivation}
                            className="px-3 py-1.5 rounded-xl bg-rose-700 text-white text-[11px] font-black font-noto active:scale-95 transition-all"
                          >
                            নিশ্চিত করুন ({toBanglaDigits(unpaidList.length)}টি)
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeactivateNow(false)}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-black font-noto"
                          >
                            বাতিল
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Section D: Live Unpaid Institutions for Current Month */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <Calendar size={17} className="text-rose-600" />
                    <h4 className="text-sm font-black font-noto">
                      চলতি মাসের বকেয়া প্রতিষ্ঠান তালিকা ({toBanglaDigits(unpaidList.length)})
                    </h4>
                  </div>

                  <div className="relative sm:w-64">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="নাম বা মোবাইল খুঁজুন..."
                      className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                        isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'
                      }`}
                    />
                  </div>
                </div>

                {filteredUnpaid.length === 0 ? (
                  <div
                    className={`py-8 px-4 rounded-3xl border text-center space-y-1.5 ${
                      isDark ? 'bg-slate-800/40 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-500'
                    }`}
                  >
                    <CheckCircle2 size={28} className="mx-auto text-emerald-500" />
                    <p className="text-xs font-black font-noto">
                      {unpaidList.length === 0
                        ? `${monthLabelBn || 'চলতি'} মাসে কোনো সক্রিয় প্রতিষ্ঠানের পেমেন্ট বকেয়া নেই।`
                        : 'অনুসন্ধানের সাথে মিলে এমন কোনো প্রতিষ্ঠান পাওয়া যায়নি।'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto custom-scrollbar pr-1">
                    {filteredUnpaid.map((item) => (
                      <div
                        key={item.id}
                        className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-200/80 shadow-xs'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h5 className="text-xs sm:text-sm font-black font-noto truncate">{item.name}</h5>
                            {(item.sent_flags.sms_12 || item.sent_flags.sms_14) && (
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-[10px] font-black font-noto">
                                SMS পাঠানো
                              </span>
                            )}
                            {(item.sent_flags.voice_12 || item.sent_flags.voice_14) && (
                              <span className="px-2 py-0.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-300 text-[10px] font-black font-noto">
                                ভয়েস কল পাঠানো
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto tabular-nums">
                            <span>{item.normalized_phone || item.phone || 'নম্বর নেই'}</span>
                            <span>·</span>
                            <span>{item.package_name}</span>
                            {item.subscription_end && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock size={11} />
                                  মেয়াদ: {item.subscription_end_bn}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.normalized_phone && (
                            <a
                              href={buildWhatsAppLink(item)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black font-noto flex items-center gap-1.5"
                            >
                              <MessageCircle size={13} />
                              <span>WhatsApp</span>
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => handleSendSingleSms(item)}
                            disabled={sendingSingleId === item.id || !item.normalized_phone}
                            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-black font-noto flex items-center gap-1.5 cursor-pointer"
                          >
                            {sendingSingleId === item.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Send size={13} />
                            )}
                            <span>SMS</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div
          className={`p-4 sm:px-6 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-400 font-noto truncate">
            {config.last_cron_summary?.message
              ? `সর্বশেষ রান: ${config.last_cron_summary.message}`
              : 'প্রতিদিন সকাল ১০টায় (ঢাকা) স্বয়ংক্রিয় রিমাইন্ডার চেক হয়'}
          </div>

          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={saving || loading}
            className="px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-black font-noto flex items-center justify-center gap-2 cursor-pointer shrink-0 shadow-sm"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            <span>{lang === 'bn' ? 'সেটিংস সেভ করুন' : 'Save Settings'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SubscriptionReminderControlModal;
