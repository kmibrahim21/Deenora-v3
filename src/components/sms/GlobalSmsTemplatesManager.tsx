import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { getAuthHeaders } from 'supabase';
import {
  DEFAULT_GLOBAL_SMS_TEMPLATES,
  GlobalSmsTemplateItem,
  SMS_TEMPLATE_CATEGORIES,
  SUPPORTED_SMS_SHORTCODES,
  SmsTemplateCategory,
  SmsTemplateLang,
  SmsTemplateLengthMode,
  SmsTemplateVariants,
  getVariantText,
  mergeGlobalSmsTemplates,
  serializeGlobalSmsTemplateBody,
} from 'constants/defaultSmsTemplates';
import { ShortcodeService } from 'services/ShortcodeService';
import { getSmsLengthInfo } from 'utils/smsUtils';
import { toBnDigit } from 'utils/calendarUtils';

interface GlobalSmsTemplatesManagerProps {
  isDark?: boolean;
}

interface EditorFormState {
  dbId?: string;
  key: string;
  category: SmsTemplateCategory;
  title_bn: string;
  title_en: string;
  variants: SmsTemplateVariants;
  isBuiltinKey: boolean;
}

const EMPTY_FORM: EditorFormState = {
  dbId: undefined,
  key: '',
  category: 'notice',
  title_bn: '',
  title_en: '',
  variants: {
    bn_short: '{institution_name}\n',
    bn_long: '{institution_name}\n',
    en_short: '{institution_name}\n',
    en_long: '{institution_name}\n',
  },
  isBuiltinKey: false,
};

const GlobalSmsTemplatesManager: React.FC<GlobalSmsTemplatesManagerProps> = ({ isDark = false }) => {
  const [dbGlobalRows, setDbGlobalRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [previewLang, setPreviewLang] = useState<SmsTemplateLang>('bn');
  const [previewLength, setPreviewLength] = useState<SmsTemplateLengthMode>('short');

  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<EditorFormState>(EMPTY_FORM);
  const [activeVariantField, setActiveVariantField] = useState<keyof SmsTemplateVariants>('bn_short');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchGlobalTemplates = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'get_templates', globalOnly: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'গ্লোবাল টেমপ্লেট লোড করা যায়নি');
      setDbGlobalRows(Array.isArray(json.globalTemplates) ? json.globalTemplates : []);
    } catch (err: any) {
      console.error('Error fetching global SMS templates:', err);
      setErrorMsg(err.message || 'গ্লোবাল টেমপ্লেট লোড করতে সমস্যা হয়েছে');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGlobalTemplates();
  }, [fetchGlobalTemplates]);

  const templates = useMemo<GlobalSmsTemplateItem[]>(() => {
    const merged = mergeGlobalSmsTemplates(dbGlobalRows);
    return merged.length > 0 ? merged : DEFAULT_GLOBAL_SMS_TEMPLATES;
  }, [dbGlobalRows]);

  const openCreateModal = () => {
    setForm({
      ...EMPTY_FORM,
      key: `global_custom_${Date.now()}`,
      variants: {
        bn_short: '{institution_name}\n',
        bn_long: '{institution_name}\n',
        en_short: '{institution_name}\n',
        en_long: '{institution_name}\n',
      },
    });
    setActiveVariantField('bn_short');
    setErrorMsg(null);
    setShowEditor(true);
  };

  const openEditModal = (tpl: GlobalSmsTemplateItem) => {
    setForm({
      dbId: tpl.db_id,
      key: tpl.key,
      category: tpl.category,
      title_bn: tpl.title_bn,
      title_en: tpl.title_en,
      variants: { ...tpl.variants },
      isBuiltinKey: Boolean(tpl.is_builtin_key),
    });
    setActiveVariantField('bn_short');
    setErrorMsg(null);
    setShowEditor(true);
  };

  const handleInsertShortcode = (code: string) => {
    setForm((prev) => ({
      ...prev,
      variants: {
        ...prev.variants,
        [activeVariantField]: `${prev.variants[activeVariantField]}${code}`,
      },
    }));
  };

  const handleSaveGlobalTemplate = async () => {
    if (!form.title_bn.trim() || !form.title_en.trim()) {
      setErrorMsg('বাংলা ও ইংরেজি শিরোনাম উভয়ই দিতে হবে।');
      return;
    }
    if (
      !form.variants.bn_short.trim() ||
      !form.variants.bn_long.trim() ||
      !form.variants.en_short.trim() ||
      !form.variants.en_long.trim()
    ) {
      setErrorMsg('৪টি ভার্সনই (বাংলা শর্ট/লং এবং English Short/Long) পূরণ করুন।');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const serializedBody = serializeGlobalSmsTemplateBody({
        key: form.key || `global_custom_${Date.now()}`,
        category: form.category,
        title_bn: form.title_bn.trim(),
        title_en: form.title_en.trim(),
        variants: form.variants,
      });

      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'save_template',
          is_global: true,
          id: form.dbId || undefined,
          title: form.title_bn.trim(),
          body: serializedBody,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'গ্লোবাল টেমপ্লেট সেভ করা যায়নি');

      setShowEditor(false);
      setSuccessMsg('গ্লোবাল SMS টেমপ্লেট সফলভাবে আপডেট হয়েছে — সকল প্রতিষ্ঠানে সিঙ্ক হয়ে গেছে।');
      await fetchGlobalTemplates();
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'সেভ করতে সমস্যা হয়েছে');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDbGlobal = async (tpl: GlobalSmsTemplateItem) => {
    if (!tpl.db_id) return;
    setDeletingId(tpl.db_id);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'delete_template', id: tpl.db_id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'টেমপ্লেট ডিলিট করা যায়নি');

      setConfirmDeleteId(null);
      setSuccessMsg(
        tpl.is_builtin_key
          ? 'টেমপ্লেটটি সিস্টেম ডিফল্ট ভার্সনে রিসেট করা হয়েছে।'
          : 'গ্লোবাল SMS টেমপ্লেট স্থায়ীভাবে মুছে ফেলা হয়েছে।'
      );
      await fetchGlobalTemplates();
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg(err.message || 'ডিলিট করতে সমস্যা হয়েছে');
    } finally {
      setDeletingId(null);
    }
  };

  const renderVariantCount = (text: string, vLang: SmsTemplateLang) => {
    const sampleInst = vLang === 'bn' ? 'প্রতিষ্ঠান' : 'Institution';
    const preview = ShortcodeService.getPreviewMessage(text, sampleInst, vLang);
    const info = getSmsLengthInfo(preview);
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black tabular-nums ${
          info.parts <= 1
            ? isDark
              ? 'bg-emerald-950/60 text-emerald-300'
              : 'bg-emerald-50 text-emerald-700'
            : isDark
              ? 'bg-amber-950/60 text-amber-300'
              : 'bg-amber-50 text-amber-700'
        }`}
      >
        <Zap size={10} />
        {toBnDigit(info.parts)} SMS • {toBnDigit(info.length)}/{toBnDigit(info.maxAllowed)}
      </span>
    );
  };

  return (
    <div
      className={`p-5 sm:p-6 rounded-3xl border space-y-4 ${
        isDark
          ? 'bg-slate-900 border-slate-800'
          : 'bg-white border-slate-200/80 shadow-sm'
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Globe size={20} />
          </div>
          <div>
            <h3
              className={`text-sm sm:text-base font-black font-noto ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              সবার জন্য গ্লোবাল SMS টেমপ্লেট ({toBnDigit(templates.length)} টি)
            </h3>
            <p className="text-[11px] font-bold text-slate-400 font-noto mt-0.5">
              এখানে বাংলা/English ও শর্ট/লং ৪টি ভার্সন এডিট বা নতুন টেমপ্লেট যোগ করলে সকল প্রতিষ্ঠানে অটোমেটিক সিঙ্ক হয়ে যাবে।
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={fetchGlobalTemplates}
            disabled={loading}
            className={`h-9 px-3 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 cursor-pointer font-noto ${
              isDark
                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>রিফ্রেশ</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer font-noto"
          >
            <Plus size={14} />
            <span>নতুন গ্লোবাল টেমপ্লেট</span>
          </button>
        </div>
      </div>

      {/* Preview Controls */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl border ${
          isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200/70'
        }`}
      >
        <div className="inline-flex items-center p-0.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setPreviewLang('bn')}
            className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer font-noto ${
              previewLang === 'bn' ? 'bg-blue-600 text-white' : 'text-slate-500'
            }`}
          >
            বাংলা (BN)
          </button>
          <button
            type="button"
            onClick={() => setPreviewLang('en')}
            className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
              previewLang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-500'
            }`}
          >
            English (EN)
          </button>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setPreviewLength('short')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer font-noto ${
              previewLength === 'short' ? 'bg-emerald-600 text-white' : 'text-slate-500'
            }`}
          >
            শর্ট ভার্সন (১ SMS)
          </button>
          <button
            type="button"
            onClick={() => setPreviewLength('long')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer font-noto ${
              previewLength === 'long' ? 'bg-indigo-600 text-white' : 'text-slate-500'
            }`}
          >
            লং ভার্সন (বিস্তারিত)
          </button>
        </div>
      </div>

      {errorMsg && !showEditor && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold font-noto flex items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold font-noto flex items-center gap-2">
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Templates Grid */}
      {loading && dbGlobalRows.length === 0 ? (
        <div className="py-10 flex justify-center">
          <Loader2 size={26} className="animate-spin text-blue-600" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {templates.map((tpl) => {
            const catMeta = SMS_TEMPLATE_CATEGORIES.find((c) => c.id === tpl.category);
            const activeText = getVariantText(tpl, previewLang, previewLength);

            return (
              <div
                key={tpl.id}
                className={`p-4 rounded-2xl border flex flex-col gap-2.5 ${
                  isDark
                    ? 'bg-slate-800/70 border-slate-700'
                    : 'bg-slate-50/70 border-slate-200/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4
                        className={`text-xs font-black font-noto truncate ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {tpl.title_bn}
                      </h4>
                      <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 text-[9px] font-black font-noto">
                        {catMeta?.label_bn || tpl.category}
                      </span>
                      {tpl.is_db_record ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-[9px] font-black font-noto">
                          {tpl.is_builtin_key ? 'কাস্টমাইজড' : 'DB গ্লোবাল'}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[9px] font-black font-noto">
                          ডিফল্ট
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-bold text-slate-400 truncate mt-0.5">
                      {tpl.title_en}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(tpl)}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                        isDark
                          ? 'bg-slate-700 text-blue-300 hover:bg-blue-600 hover:text-white'
                          : 'bg-white border border-slate-200 text-blue-600 hover:bg-blue-600 hover:text-white'
                      }`}
                      title="৪টি ভার্সন এডিট করুন"
                    >
                      <Edit3 size={13} />
                    </button>

                    {tpl.is_db_record && tpl.db_id && (
                      confirmDeleteId === tpl.db_id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === tpl.db_id}
                            onClick={() => handleDeleteDbGlobal(tpl)}
                            className="px-2 h-8 rounded-lg bg-rose-600 text-white text-[10px] font-black cursor-pointer font-noto flex items-center gap-1"
                          >
                            {deletingId === tpl.db_id ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <span>{tpl.is_builtin_key ? 'রিসেট' : 'মুছুন'}</span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 h-8 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-200 text-[10px] font-black cursor-pointer font-noto"
                          >
                            না
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(tpl.db_id || null)}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                            isDark
                              ? 'bg-rose-950/50 text-rose-400 hover:bg-rose-900'
                              : 'bg-rose-50 text-rose-600 hover:bg-rose-100'
                          }`}
                          title={tpl.is_builtin_key ? 'ডিফল্টে রিসেট করুন' : 'ডিলিট করুন'}
                        >
                          {tpl.is_builtin_key ? <RotateCcw size={13} /> : <Trash2 size={13} />}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border text-xs font-medium font-noto whitespace-pre-line leading-relaxed flex-1 ${
                    isDark
                      ? 'bg-slate-900 border-slate-700/80 text-slate-200'
                      : 'bg-white border-slate-200/80 text-slate-700'
                  }`}
                >
                  {activeText}
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] font-bold text-slate-400 font-noto">
                    {previewLang === 'bn' ? 'বাংলা' : 'English'} ·{' '}
                    {previewLength === 'short' ? 'শর্ট ভার্সন' : 'লং ভার্সন'}
                  </span>
                  {renderVariantCount(activeText, previewLang)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit 4-Variant Modal */}
      {showEditor &&
        createPortal(
          <div
            onClick={() => !saving && setShowEditor(false)}
            className="fixed inset-0 z-[700] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl border shadow-2xl p-5 sm:p-6 space-y-4 ${
                isDark
                  ? 'bg-slate-900 border-slate-700 text-white'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center">
                    <Globe size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-black font-noto">
                      {form.dbId || form.isBuiltinKey
                        ? 'গ্লোবাল SMS টেমপ্লেট এডিট করুন'
                        : 'নতুন গ্লোবাল SMS টেমপ্লেট যোগ করুন'}
                    </h3>
                    <p className="text-[11px] font-bold text-slate-400 font-noto">
                      সকল প্রতিষ্ঠানে একসাথে আপডেট হবে ({'{institution_name}'} প্রথম লাইনে রাখুন)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !saving && setShowEditor(false)}
                  className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-rose-500 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold font-noto">
                  {errorMsg}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase block mb-1 font-noto">
                    শিরোনাম (বাংলা)
                  </label>
                  <input
                    type="text"
                    value={form.title_bn}
                    onChange={(e) => setForm((p) => ({ ...p, title_bn: e.target.value }))}
                    placeholder="যেমন: উপস্থিতি বার্তা"
                    className={`w-full h-10 px-3 rounded-xl border text-xs font-bold font-noto outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase block mb-1">
                    Title (English)
                  </label>
                  <input
                    type="text"
                    value={form.title_en}
                    onChange={(e) => setForm((p) => ({ ...p, title_en: e.target.value }))}
                    placeholder="e.g. Attendance Present"
                    className={`w-full h-10 px-3 rounded-xl border text-xs font-bold outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase block mb-1 font-noto">
                    ক্যাটাগরি
                  </label>
                  <select
                    value={form.category}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, category: e.target.value as SmsTemplateCategory }))
                    }
                    className={`w-full h-10 px-3 rounded-xl border text-xs font-bold font-noto outline-none ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                    }`}
                  >
                    {SMS_TEMPLATE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label_bn} ({c.label_en})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Shortcode Quick Insert Bar */}
              <div
                className={`p-3 rounded-2xl border space-y-1.5 ${
                  isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-blue-50/50 border-blue-100'
                }`}
              >
                <p className="text-[10px] font-black text-blue-600 dark:text-blue-400 font-noto">
                  শর্টকোড ক্লিক করে বসান (সক্রিয় বক্স: {activeVariantField})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {SUPPORTED_SMS_SHORTCODES.map((sc) => (
                    <button
                      key={sc.code}
                      type="button"
                      onClick={() => handleInsertShortcode(sc.code)}
                      className={`px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-blue-500'
                          : 'bg-white border-blue-200 text-slate-700 hover:bg-blue-100'
                      }`}
                    >
                      {sc.code}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4 Variants Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      field: 'bn_short' as const,
                      label: 'বাংলা — শর্ট ভার্সন (১ SMS)',
                      vLang: 'bn' as const,
                    },
                    {
                      field: 'bn_long' as const,
                      label: 'বাংলা — লং ভার্সন (বিস্তারিত)',
                      vLang: 'bn' as const,
                    },
                    {
                      field: 'en_short' as const,
                      label: 'English — Short (1 SMS)',
                      vLang: 'en' as const,
                    },
                    {
                      field: 'en_long' as const,
                      label: 'English — Long (Detailed)',
                      vLang: 'en' as const,
                    },
                  ]
                ).map(({ field, label, vLang }) => (
                  <div key={field} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-black font-noto text-slate-600 dark:text-slate-300">
                        {label}
                      </label>
                      {renderVariantCount(form.variants[field], vLang)}
                    </div>
                    <textarea
                      rows={3}
                      value={form.variants[field]}
                      onFocus={() => setActiveVariantField(field)}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          variants: { ...p.variants, [field]: e.target.value },
                        }))
                      }
                      className={`w-full p-3 rounded-xl border text-xs font-bold font-noto outline-none resize-none leading-relaxed ${
                        activeVariantField === field
                          ? 'border-blue-500 ring-1 ring-blue-500/30'
                          : isDark
                            ? 'border-slate-700'
                            : 'border-slate-200'
                      } ${isDark ? 'bg-slate-800 text-white' : 'bg-slate-50 text-slate-800'}`}
                    />
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setShowEditor(false)}
                  className={`h-10 px-4 rounded-xl text-xs font-black cursor-pointer font-noto ${
                    isDark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveGlobalTemplate}
                  className="h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-2 shadow-sm active:scale-95 transition-all disabled:opacity-50 cursor-pointer font-noto"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>সবার জন্য সেভ করুন</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default GlobalSmsTemplatesManager;
