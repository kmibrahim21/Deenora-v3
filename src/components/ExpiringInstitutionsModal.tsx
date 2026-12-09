import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  Play,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import { getAuthHeaders } from '../supabase';
import { Language, SubscriptionExpiryReminderConfig } from '../types';
import { toBanglaDigits } from '../utils/subscriptionUtils';

export interface ExpiringInstitutionRow {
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

interface ExpiringInstitutionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  isDark: boolean;
  onCountChange?: (count: number) => void;
}

const DEFAULT_TEMPLATE =
  'সম্মানিত এডমিন, "{institution_name}" এর সফটওয়্যার সাবস্ক্রিপশন মেয়াদ আর {days} দিন বাকি ({expiry_date})। নিরবচ্ছিন্ন সেবা চালু রাখতে দ্রুত নবায়ন করুন। ধন্যবাদ - Deenora';

const ExpiringInstitutionsModal: React.FC<ExpiringInstitutionsModalProps> = ({
  isOpen,
  onClose,
  lang,
  isDark,
  onCountChange,
}) => {
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<ExpiringInstitutionRow[]>([]);
  const [settings, setSettings] = useState<SubscriptionExpiryReminderConfig>({
    enabled: true,
    include_day_zero: false,
    template_text: DEFAULT_TEMPLATE,
    last_cron_run_at: null,
    last_cron_summary: null,
  });
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [runningAutoCheck, setRunningAutoCheck] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'urgent' | 'soon'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadExpiring = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=get-expiring-institutions&maxDays=7', {
        method: 'GET',
        headers,
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'তথ্য লোড করা যায়নি।');
      }
      const list = Array.isArray(data.expiring) ? data.expiring : [];
      setItems(list);
      if (onCountChange) onCountChange(list.length);
      if (data.settings) {
        setSettings({
          enabled: data.settings.enabled !== false,
          include_day_zero: data.settings.include_day_zero === true,
          template_text: data.settings.template_text || DEFAULT_TEMPLATE,
          last_cron_run_at: data.settings.last_cron_run_at || null,
          last_cron_summary: data.settings.last_cron_summary || null,
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || (lang === 'bn' ? 'তালিকা লোড করতে সমস্যা হয়েছে।' : 'Failed to load list.'),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadExpiring();
    }
  }, [isOpen]);

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=save-subscription-reminder-settings', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          enabled: settings.enabled,
          include_day_zero: Boolean(settings.include_day_zero),
          template_text: settings.template_text,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'সেটিংস সেভ করা যায়নি।');
      }
      if (data.settings) setSettings(data.settings);
      setFeedback({
        type: 'success',
        text: lang === 'bn' ? 'অটো রিমাইন্ডার সেটিংস সেভ হয়েছে।' : 'Auto-reminder settings saved.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || (lang === 'bn' ? 'সেটিংস সেভ করা যায়নি।' : 'Failed to save settings.'),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunAutoCheckNow = async () => {
    setRunningAutoCheck(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=run-subscription-reminders', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'অটো চেক চালানো যায়নি।');
      }
      setFeedback({
        type: 'success',
        text: data?.result?.message || (lang === 'bn' ? 'অটো চেক সম্পন্ন হয়েছে।' : 'Auto-check completed.'),
      });
      await loadExpiring();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || (lang === 'bn' ? 'অটো চেক ব্যর্থ হয়েছে।' : 'Auto-check failed.'),
      });
    } finally {
      setRunningAutoCheck(false);
    }
  };

  const handleSendSingleSms = async (item: ExpiringInstitutionRow) => {
    if (sendingId) return;
    setSendingId(item.id);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/system?action=send-expiry-sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ institutionId: item.id }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'SMS পাঠানো যায়নি।');
      }
      setSentIds((prev) => ({ ...prev, [item.id]: true }));
      setFeedback({
        type: 'success',
        text:
          lang === 'bn'
            ? `"${item.name}"-কে সিস্টেম SMS পাঠানো হয়েছে (${item.normalized_phone})।`
            : `Reminder SMS sent to "${item.name}" (${item.normalized_phone}).`,
      });
      await loadExpiring();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || (lang === 'bn' ? 'SMS পাঠানো ব্যর্থ হয়েছে।' : 'Failed to send SMS.'),
      });
    } finally {
      setSendingId(null);
    }
  };

  const buildWhatsAppLink = (item: ExpiringInstitutionRow): string => {
    const clean = item.normalized_phone;
    if (!clean) return '#';
    const dayPhrase =
      item.days_remaining === 0
        ? 'আজই শেষ হচ্ছে'
        : `আর মাত্র ${toBanglaDigits(item.days_remaining)} দিন বাকি`;
    const message = `আসসালামু আলাইকুম। "${item.name}" এর Deenora সফটওয়্যার সাবস্ক্রিপশন মেয়াদ ${dayPhrase} (${item.expiry_date_bn})। নিরবচ্ছিন্ন সেবা চালু রাখতে দ্রুত নবায়ন করার অনুরোধ রইলো। ধন্যবাদ।`;
    return `https://wa.me/88${clean}?text=${encodeURIComponent(message)}`;
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterMode === 'urgent' && item.days_remaining > 1) return false;
      if (filterMode === 'soon' && (item.days_remaining < 2 || item.days_remaining > 3)) return false;
      if (q) {
        const matchName = item.name.toLowerCase().includes(q);
        const matchPhone = item.phone.toLowerCase().includes(q) || item.normalized_phone.includes(q);
        return matchName || matchPhone;
      }
      return true;
    });
  }, [items, filterMode, searchQuery]);

  if (!isOpen) return null;

  const urgentCount = items.filter((i) => i.days_remaining <= 1).length;
  const threeDayCount = items.filter((i) => i.days_remaining >= 2 && i.days_remaining <= 3).length;

  return createPortal(
    <div className="modal-overlay bg-slate-900/55 backdrop-blur-xl z-[9999] flex items-end sm:items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
      <div
        className={`w-full max-w-3xl rounded-t-[2.25rem] sm:rounded-[2.75rem] border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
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
            <div className="w-11 h-11 rounded-2xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Bell size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-black font-noto truncate">
                {lang === 'bn' ? 'আসন্ন মেয়াদোত্তীর্ণ প্রতিষ্ঠানসমূহ' : 'Expiring Institutions (Next 7 Days)'}
              </h3>
              <p className="text-[11px] font-bold text-slate-400 font-noto">
                {lang === 'bn'
                  ? 'আগামী ৭ দিনের মধ্যে মেয়াদ শেষ হবে — ১ ক্লিকে WhatsApp ও সিস্টেম SMS রিমাইন্ডার'
                  : 'Root institutions expiring within 7 days · 1-click WhatsApp & system SMS'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettingsPanel((v) => !v)}
              className={`px-3 py-2 rounded-xl border text-xs font-black font-noto flex items-center gap-1.5 transition-colors cursor-pointer ${
                showSettingsPanel
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-slate-600'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Settings2 size={14} />
              <span className="hidden sm:inline">{lang === 'bn' ? 'অটো সেটিংস' : 'Auto Settings'}</span>
            </button>
            <button
              type="button"
              onClick={loadExpiring}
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
        <div className="p-4 sm:p-6 overflow-y-auto custom-scrollbar space-y-4 flex-1">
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
              <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
                <X size={14} />
              </button>
            </div>
          )}

          {/* Auto Reminder Controls Drawer */}
          {showSettingsPanel && (
            <div
              className={`p-4 sm:p-5 rounded-3xl border space-y-4 ${
                isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-black font-noto">
                    {lang === 'bn' ? 'অটো প্রি-এক্সপায়ারি SMS সেটিংস' : 'Automated Pre-Expiry SMS Settings'}
                  </h4>
                  <p className="text-[11px] font-bold text-slate-400 font-noto">
                    {lang === 'bn'
                      ? 'প্রতিদিন সকাল ১০টায় (ঢাকা সময়) মেয়াদ শেষের ৩ দিন ও ১ দিন আগে সিস্টেম গেটওয়ে থেকে SMS যাবে (গ্রাহকের ব্যালেন্স কাটবে না)।'
                      : 'Runs daily at 10:00 AM Asia/Dhaka via platform SMS gateway without deducting customer SMS balance.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSettings((prev) => ({ ...prev, enabled: !prev.enabled }))}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto transition-all cursor-pointer ${
                    settings.enabled
                      ? 'bg-emerald-600 text-white'
                      : isDark
                        ? 'bg-slate-700 text-slate-300'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {settings.enabled
                    ? lang === 'bn'
                      ? 'অটো SMS চালু'
                      : 'Auto SMS ON'
                    : lang === 'bn'
                      ? 'অটো SMS বন্ধ'
                      : 'Auto SMS OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-1">
                <span className="text-xs font-bold font-noto text-slate-600 dark:text-slate-300">
                  {lang === 'bn'
                    ? 'মেয়াদ শেষের দিন (০ দিন বাকি) তারিখেও অটো SMS পাঠান'
                    : 'Also send on exact expiry day (0 days remaining)'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({ ...prev, include_day_zero: !prev.include_day_zero }))
                  }
                  className={`w-12 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                    settings.include_day_zero ? 'bg-blue-600' : isDark ? 'bg-slate-700' : 'bg-slate-300'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      settings.include_day_zero ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-black text-slate-500 dark:text-slate-300 font-noto">
                    {lang === 'bn' ? 'SMS মেসেজ টেমপ্লেট' : 'SMS Message Template'}
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {['{institution_name}', '{days}', '{expiry_date}'].map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            template_text: `${prev.template_text} ${tag}`.trim(),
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
                  value={settings.template_text}
                  onChange={(e) => setSettings((prev) => ({ ...prev, template_text: e.target.value }))}
                  className={`w-full p-3.5 rounded-2xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                  }`}
                />
              </div>

              {settings.last_cron_summary && (
                <div
                  className={`p-3 rounded-2xl border text-[11px] font-bold font-noto ${
                    isDark ? 'bg-slate-900/60 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <span>সর্বশেষ রান: {settings.last_cron_summary.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleRunAutoCheckNow}
                  disabled={runningAutoCheck}
                  className={`px-4 py-2.5 rounded-xl border text-xs font-black font-noto flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'bg-amber-950/50 border-amber-700 text-amber-300 hover:bg-amber-900/50'
                      : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                  }`}
                >
                  {runningAutoCheck ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                  <span>{lang === 'bn' ? 'এখনই অটো চেক চালান' : 'Run Check Now'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  disabled={savingSettings}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black font-noto flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>{lang === 'bn' ? 'সেটিংস সেভ করুন' : 'Save Settings'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Filter Tabs & Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto tabular-nums cursor-pointer transition-all ${
                  filterMode === 'all'
                    ? 'bg-blue-600 text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {lang === 'bn' ? `সকল (${toBanglaDigits(items.length)})` : `All (${items.length})`}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('urgent')}
                className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto tabular-nums cursor-pointer transition-all ${
                  filterMode === 'urgent'
                    ? 'bg-rose-600 text-white'
                    : isDark
                      ? 'bg-slate-800 text-rose-300'
                      : 'bg-rose-50 text-rose-700'
                }`}
              >
                {lang === 'bn' ? `জরুরি ০-১ দিন (${toBanglaDigits(urgentCount)})` : `Urgent ≤1d (${urgentCount})`}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('soon')}
                className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto tabular-nums cursor-pointer transition-all ${
                  filterMode === 'soon'
                    ? 'bg-amber-600 text-white'
                    : isDark
                      ? 'bg-slate-800 text-amber-300'
                      : 'bg-amber-50 text-amber-700'
                }`}
              >
                {lang === 'bn' ? `২-৩ দিন (${toBanglaDigits(threeDayCount)})` : `2-3 Days (${threeDayCount})`}
              </button>
            </div>

            <div className="relative sm:w-64">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'bn' ? 'নাম বা মোবাইল খুঁজুন...' : 'Search name or phone...'}
                className={`w-full pl-9 pr-3.5 py-2 rounded-xl border text-xs font-bold font-noto outline-none focus:border-blue-500 ${
                  isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              />
            </div>
          </div>

          {/* Expiring List */}
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3">
              <Loader2 className="animate-spin text-blue-600" size={28} />
              <p className="text-xs font-bold text-slate-400 font-noto">
                {lang === 'bn' ? 'আসন্ন মেয়াদোত্তীর্ণ তালিকা লোড হচ্ছে...' : 'Loading expiring institutions...'}
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div
              className={`py-12 px-4 rounded-3xl border text-center space-y-2 ${
                isDark ? 'bg-slate-800/40 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-500'
              }`}
            >
              <CheckCircle2 size={34} className="mx-auto text-emerald-500" />
              <p className="text-sm font-black font-noto">
                {lang === 'bn'
                  ? 'আগামী ৭ দিনের মধ্যে মেয়াদ শেষ হওয়ার মতো কোনো প্রতিষ্ঠান পাওয়া যায়নি।'
                  : 'No active institutions expiring within the next 7 days.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const isUrgent = item.days_remaining <= 1;
                const isSending = sendingId === item.id;
                const sentNow = sentIds[item.id] === true;
                const remainingLabel =
                  lang === 'bn'
                    ? item.days_remaining === 0
                      ? 'আজই শেষ'
                      : `${toBanglaDigits(item.days_remaining)} দিন বাকি`
                    : item.days_remaining === 0
                      ? 'Expires today'
                      : `${item.days_remaining}d left`;

                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-all ${
                      isUrgent
                        ? isDark
                          ? 'bg-rose-950/25 border-rose-500/35'
                          : 'bg-rose-50/60 border-rose-200'
                        : isDark
                          ? 'bg-slate-800/55 border-slate-700'
                          : 'bg-white border-slate-200/80 shadow-xs'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h5 className="text-sm font-black font-noto truncate">{item.name}</h5>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-black font-noto tabular-nums ${
                            isUrgent
                              ? 'bg-rose-600 text-white'
                              : item.days_remaining <= 3
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {isUrgent ? <AlertTriangle size={11} /> : <Clock size={11} />}
                          <span>{remainingLabel}</span>
                        </span>
                        {(item.milestone_sent || sentNow) && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-black font-noto">
                            <CheckCircle2 size={11} />
                            <span>{lang === 'bn' ? 'SMS পাঠানো হয়েছে' : 'SMS Sent'}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-bold text-slate-500 dark:text-slate-400 font-noto tabular-nums">
                        <span>{item.normalized_phone || item.phone || 'নম্বর নেই'}</span>
                        <span>·</span>
                        <span>{item.package_name}</span>
                        <span>·</span>
                        <span>
                          {lang === 'bn' ? `মেয়াদ: ${item.expiry_date_bn}` : `Expiry: ${item.expiry_date}`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.normalized_phone ? (
                        <a
                          href={buildWhatsAppLink(item)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black font-noto flex items-center gap-1.5 transition-all active:scale-95"
                        >
                          <MessageCircle size={14} />
                          <span>WhatsApp</span>
                        </a>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => handleSendSingleSms(item)}
                        disabled={isSending || !item.normalized_phone}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-black font-noto flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                      >
                        {isSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        <span>{lang === 'bn' ? 'SMS পাঠান' : 'Send SMS'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ExpiringInstitutionsModal;
