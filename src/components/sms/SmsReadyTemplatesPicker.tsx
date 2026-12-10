import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Edit3,
  Globe,
  Plus,
  Trash2,
} from 'lucide-react';
import { Language, SMSTemplate } from 'types';
import {
  DEFAULT_GLOBAL_SMS_TEMPLATES,
  GlobalSmsTemplateItem,
  SMS_TEMPLATE_CATEGORIES,
  SmsTemplateCategory,
  SmsTemplateLang,
  SmsTemplateLengthMode,
  extractPlainSmsBody,
  getVariantText,
  mergeGlobalSmsTemplates,
} from 'constants/defaultSmsTemplates';
import { ShortcodeService } from 'services/ShortcodeService';
import { getSmsLengthInfo } from 'utils/smsUtils';
import { toBnDigit } from 'utils/calendarUtils';

export interface SelectedSmsTemplatePayload {
  id: string;
  title: string;
  body: string;
  isGlobal: boolean;
  key?: string;
}

interface SmsReadyTemplatesPickerProps {
  lang: Language;
  institutionName?: string;
  customTemplates: SMSTemplate[];
  globalDbTemplates?: any[];
  selectedId?: string | null;
  onSelect: (payload: SelectedSmsTemplatePayload) => void;
  /** Optional management callbacks for custom institution templates (used in WalletSMS Templates tab) */
  onEditCustom?: (template: SMSTemplate) => void;
  onDeleteCustom?: (template: SMSTemplate) => void;
  /** Optional CTA in empty "My Templates" tab */
  onCreateCustom?: () => void;
  /** Optional default category filter (e.g. 'attendance' in Attendance page) */
  defaultCategory?: 'all' | SmsTemplateCategory;
  /** Compact list mode for popups (Bulk SMS, SMSModal, Attendance) */
  compact?: boolean;
  isDark?: boolean;
  hideCustomSection?: boolean;
  /** Optional external search filter (passed by SmsTemplatePickerModal) */
  searchQuery?: string;
}

const SmsReadyTemplatesPicker: React.FC<SmsReadyTemplatesPickerProps> = ({
  lang,
  institutionName,
  customTemplates,
  globalDbTemplates = [],
  selectedId,
  onSelect,
  onEditCustom,
  onDeleteCustom,
  onCreateCustom,
  defaultCategory = 'all',
  compact = false,
  isDark = false,
  hideCustomSection = false,
  searchQuery = '',
}) => {
  const [tplLang, setTplLang] = useState<SmsTemplateLang>(lang === 'en' ? 'en' : 'bn');
  const [lengthMode, setLengthMode] = useState<SmsTemplateLengthMode>('short');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SmsTemplateCategory>(defaultCategory);

  const cleanCustomTemplates = useMemo(
    () =>
      (Array.isArray(customTemplates) ? customTemplates : []).filter(
        (t) => t && !t.is_global
      ),
    [customTemplates]
  );

  const [sourceTab, setSourceTab] = useState<'system' | 'custom'>(() => {
    if (hideCustomSection) return 'system';
    if (selectedId && cleanCustomTemplates.some((t) => t.id === selectedId)) return 'custom';
    return 'system';
  });

  useEffect(() => {
    if (hideCustomSection) {
      setSourceTab('system');
      return;
    }
    if (selectedId && cleanCustomTemplates.some((t) => t.id === selectedId)) {
      setSourceTab('custom');
    }
  }, [selectedId, hideCustomSection, cleanCustomTemplates.length]);

  const safeInstName =
    (institutionName || '').trim() || (tplLang === 'bn' ? 'প্রতিষ্ঠান' : 'Institution');

  const mergedGlobals = useMemo<GlobalSmsTemplateItem[]>(() => {
    const merged = mergeGlobalSmsTemplates(globalDbTemplates);
    return merged.length > 0 ? merged : DEFAULT_GLOBAL_SMS_TEMPLATES;
  }, [globalDbTemplates]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredGlobals = useMemo(() => {
    let list = mergedGlobals;
    if (compact) {
      if (defaultCategory !== 'all') {
        const prioritized = list.filter((g) => g.category === defaultCategory);
        const others = list.filter((g) => g.category !== defaultCategory);
        list = [...prioritized, ...others];
      }
    } else if (categoryFilter !== 'all') {
      list = list.filter((g) => g.category === categoryFilter);
    }

    if (!normalizedQuery) return list;
    return list.filter((tpl) => {
      const tBn = String(tpl.title_bn || '').toLowerCase();
      const tEn = String(tpl.title_en || '').toLowerCase();
      const body = getVariantText(tpl, tplLang, lengthMode).toLowerCase();
      return tBn.includes(normalizedQuery) || tEn.includes(normalizedQuery) || body.includes(normalizedQuery);
    });
  }, [mergedGlobals, categoryFilter, compact, defaultCategory, normalizedQuery, tplLang, lengthMode]);

  const filteredCustoms = useMemo(() => {
    if (!normalizedQuery) return cleanCustomTemplates;
    return cleanCustomTemplates.filter((tmp) => {
      const title = String(tmp.title || '').toLowerCase();
      const body = extractPlainSmsBody(tmp.body, tplLang, lengthMode).toLowerCase();
      return title.includes(normalizedQuery) || body.includes(normalizedQuery);
    });
  }, [cleanCustomTemplates, normalizedQuery, tplLang, lengthMode]);

  const formatCount = (n: number) => (lang === 'bn' ? toBnDigit(n) : String(n));

  const renderSmsMeta = (rawBody: string, previewLang?: SmsTemplateLang, slim = false) => {
    const preview = ShortcodeService.getPreviewMessage(rawBody, safeInstName, previewLang);
    const info = getSmsLengthInfo(preview);
    const isSingle = info.parts <= 1;
    const isBnUi = lang === 'bn';
    const partsLabel = isBnUi ? `${toBnDigit(info.parts)} SMS` : `${info.parts} SMS`;
    const charsLabel = isBnUi ? `${toBnDigit(info.length)} অক্ষর` : `${info.length}ch`;

    return (
      <span
        className={`text-[11px] font-bold shrink-0 tabular-nums whitespace-nowrap ${
          isSingle
            ? isDark
              ? 'text-emerald-400'
              : 'text-emerald-700'
            : isDark
              ? 'text-amber-400'
              : 'text-amber-700'
        }`}
      >
        {slim ? partsLabel : `${partsLabel} · ${charsLabel}`}
      </span>
    );
  };

  const renderSourceTabs = () => {
    if (hideCustomSection) return null;
    return (
      <div
        role="tablist"
        className={`grid grid-cols-2 gap-1.5 p-1 rounded-2xl border ${
          isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200/80'
        }`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={sourceTab === 'system'}
          onClick={() => setSourceTab('system')}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-black font-noto flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
            sourceTab === 'system'
              ? 'bg-[#2563EB] text-white shadow-sm'
              : isDark
                ? 'text-slate-300 hover:text-white'
                : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Globe size={14} className="shrink-0" />
          <span>{lang === 'bn' ? 'সিস্টেম টেমপ্লেট' : 'System Templates'}</span>
          <span
            className={`text-[11px] font-bold tabular-nums ${
              sourceTab === 'system' ? 'text-blue-100' : isDark ? 'text-slate-400' : 'text-slate-400'
            }`}
          >
            ({formatCount(mergedGlobals.length)})
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={sourceTab === 'custom'}
          onClick={() => setSourceTab('custom')}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-black font-noto flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
            sourceTab === 'custom'
              ? 'bg-[#2563EB] text-white shadow-sm'
              : isDark
                ? 'text-slate-300 hover:text-white'
                : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BookOpen size={14} className="shrink-0" />
          <span>{lang === 'bn' ? 'নিজের টেমপ্লেট' : 'My Templates'}</span>
          <span
            className={`text-[11px] font-bold tabular-nums ${
              sourceTab === 'custom' ? 'text-blue-100' : isDark ? 'text-slate-400' : 'text-slate-400'
            }`}
          >
            ({formatCount(cleanCustomTemplates.length)})
          </span>
        </button>
      </div>
    );
  };

  // COMPACT MODE: Clean, 2-tab 1-tap list (used inside SmsTemplatePickerModal & compact selectors)
  if (compact) {
    return (
      <div className="space-y-3">
        {renderSourceTabs()}

        {/* Language & Length controls only needed for System Templates */}
        {sourceTab === 'system' && (
          <div
            className={`flex items-center justify-between gap-2 pb-2 border-b ${
              isDark ? 'border-slate-800' : 'border-slate-100'
            }`}
          >
            <div
              className={`inline-flex items-center p-0.5 rounded-lg border ${
                isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/80 border-slate-200/70'
              }`}
            >
              <button
                type="button"
                onClick={() => setTplLang('bn')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer font-noto ${
                  tplLang === 'bn'
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : isDark
                      ? 'text-slate-300'
                      : 'text-slate-600'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setTplLang('en')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer ${
                  tplLang === 'en'
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : isDark
                      ? 'text-slate-300'
                      : 'text-slate-600'
                }`}
              >
                EN
              </button>
            </div>

            <div
              className={`inline-flex items-center p-0.5 rounded-lg border ${
                isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/80 border-slate-200/70'
              }`}
            >
              <button
                type="button"
                onClick={() => setLengthMode('short')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer font-noto ${
                  lengthMode === 'short'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : isDark
                      ? 'text-slate-300'
                      : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? 'শর্ট (১ SMS)' : 'Short'}
              </button>
              <button
                type="button"
                onClick={() => setLengthMode('long')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-black transition-all cursor-pointer font-noto ${
                  lengthMode === 'long'
                    ? 'bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900 shadow-xs'
                    : isDark
                      ? 'text-slate-300'
                      : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? 'লং' : 'Long'}
              </button>
            </div>
          </div>
        )}

        {/* Active Tab List */}
        <div className="space-y-1.5">
          {sourceTab === 'system' ? (
            filteredGlobals.length > 0 ? (
              filteredGlobals.map((tpl) => {
                const variantText = getVariantText(tpl, tplLang, lengthMode);
                const displayTitle = tplLang === 'bn' ? tpl.title_bn : tpl.title_en;
                const variantSelectionId = `${tpl.id}:${tplLang}_${lengthMode}`;
                const isSelected = selectedId === variantSelectionId || selectedId === tpl.id;

                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() =>
                      onSelect({
                        id: variantSelectionId,
                        title: displayTitle,
                        body: variantText,
                        isGlobal: true,
                        key: tpl.key,
                      })
                    }
                    className={`w-full text-left px-3.5 py-3 rounded-2xl border transition-colors cursor-pointer ${
                      isSelected
                        ? isDark
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#EAF4FF] border-[#2563EB] text-[#1E3A8A]'
                        : isDark
                          ? 'bg-slate-800/50 border-slate-800 hover:border-slate-700 text-slate-200'
                          : 'bg-white border-slate-200/80 hover:border-blue-300 hover:bg-slate-50/70 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-[13px] font-black font-noto truncate flex items-center gap-1.5 min-w-0">
                        {isSelected && <Check size={13} className="text-[#2563EB] shrink-0" />}
                        <span className="truncate">{displayTitle}</span>
                      </span>
                      {renderSmsMeta(variantText, tplLang, true)}
                    </div>
                    <p
                      className={`text-[11px] font-medium font-noto line-clamp-2 mt-1 leading-relaxed ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {variantText.replace(/\n+/g, ' · ')}
                    </p>
                  </button>
                );
              })
            ) : (
              <div className="py-8 text-center">
                <p className={`text-xs font-bold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {lang === 'bn' ? 'কোনো সিস্টেম টেমপ্লেট পাওয়া যায়নি' : 'No matching system templates found'}
                </p>
              </div>
            )
          ) : filteredCustoms.length > 0 ? (
            filteredCustoms.map((tmp) => {
              const plainBody = extractPlainSmsBody(tmp.body, tplLang, lengthMode);
              const isSelected = selectedId === tmp.id;
              return (
                <button
                  key={tmp.id}
                  type="button"
                  onClick={() =>
                    onSelect({
                      id: tmp.id,
                      title: tmp.title,
                      body: plainBody,
                      isGlobal: false,
                    })
                  }
                  className={`w-full text-left px-3.5 py-3 rounded-2xl border transition-colors cursor-pointer ${
                    isSelected
                      ? isDark
                        ? 'bg-blue-600/20 border-blue-500 text-white'
                        : 'bg-[#EAF4FF] border-[#2563EB] text-[#1E3A8A]'
                      : isDark
                        ? 'bg-slate-800/50 border-slate-800 hover:border-slate-700 text-slate-200'
                        : 'bg-white border-slate-200/80 hover:border-blue-300 hover:bg-slate-50/70 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-[13px] font-black font-noto truncate flex items-center gap-1.5 min-w-0">
                      {isSelected && <Check size={13} className="text-[#2563EB] shrink-0" />}
                      <span className="truncate">{tmp.title}</span>
                    </span>
                    {renderSmsMeta(plainBody, undefined, true)}
                  </div>
                  <p
                    className={`text-[11px] font-medium font-noto line-clamp-2 mt-1 leading-relaxed ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {plainBody.replace(/\n+/g, ' · ')}
                  </p>
                </button>
              );
            })
          ) : (
            <div className="py-8 px-4 text-center space-y-2.5">
              <div
                className={`w-11 h-11 rounded-2xl mx-auto flex items-center justify-center ${
                  isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-400'
                }`}
              >
                <BookOpen size={20} />
              </div>
              <p className={`text-xs sm:text-sm font-black font-noto ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                {normalizedQuery
                  ? (lang === 'bn' ? 'কোনো টেমপ্লেট পাওয়া যায়নি' : 'No matching template found')
                  : (lang === 'bn' ? 'এখনো আপনার নিজের কোনো টেমপ্লেট সেভ করা নেই' : 'No custom templates saved yet')}
              </p>
              <p className={`text-[11px] font-medium font-noto max-w-xs mx-auto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn'
                  ? 'সিস্টেম টেমপ্লেট ট্যাব থেকে রেডি টেমপ্লেট ব্যবহার করুন অথবা নিজের নতুন টেমপ্লেট তৈরি করুন।'
                  : 'Use a ready template from the System tab or create your own template.'}
              </p>
              {onCreateCustom && !normalizedQuery && (
                <button
                  type="button"
                  onClick={onCreateCustom}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black font-noto cursor-pointer transition-colors"
                >
                  <Plus size={14} />
                  <span>{lang === 'bn' ? 'নতুন টেমপ্লেট তৈরি করুন' : 'Create Template'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // FULL PAGE MODE (used in WalletSMS -> Templates tab): 2 clean tabs + mobile-first responsive cards
  return (
    <div className="space-y-4">
      {renderSourceTabs()}

      {sourceTab === 'system' ? (
        <div className="space-y-3.5">
          {/* Language, Short/Long, and Category filters for System Templates */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-between gap-2">
              <div
                className={`grid grid-cols-2 sm:inline-flex items-center p-1 rounded-xl border ${
                  isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/80 border-slate-200/80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setTplLang('bn')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer font-noto text-center ${
                    tplLang === 'bn'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : isDark
                        ? 'text-slate-300'
                        : 'text-slate-600'
                  }`}
                >
                  বাংলা
                </button>
                <button
                  type="button"
                  onClick={() => setTplLang('en')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer text-center ${
                    tplLang === 'en'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : isDark
                        ? 'text-slate-300'
                        : 'text-slate-600'
                  }`}
                >
                  English
                </button>
              </div>

              <div
                className={`grid grid-cols-2 sm:inline-flex items-center p-1 rounded-xl border ${
                  isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-100/80 border-slate-200/80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setLengthMode('short')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-black transition-all cursor-pointer font-noto text-center whitespace-nowrap ${
                    lengthMode === 'short'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : isDark
                        ? 'text-slate-300'
                        : 'text-slate-600'
                  }`}
                >
                  {lang === 'bn' ? 'শর্ট (১ SMS)' : 'Short'}
                </button>
                <button
                  type="button"
                  onClick={() => setLengthMode('long')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-black transition-all cursor-pointer font-noto text-center whitespace-nowrap ${
                    lengthMode === 'long'
                      ? 'bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-900 shadow-xs'
                      : isDark
                        ? 'text-slate-300'
                        : 'text-slate-600'
                  }`}
                >
                  {lang === 'bn' ? 'লং ভার্সন' : 'Long'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer font-noto border shrink-0 whitespace-nowrap ${
                  categoryFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 border-slate-700'
                      : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {lang === 'bn' ? 'সবগুলো' : 'All'}
              </button>
              {SMS_TEMPLATE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer font-noto border shrink-0 whitespace-nowrap ${
                    categoryFilter === cat.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : isDark
                        ? 'bg-slate-800 text-slate-300 border-slate-700'
                        : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {lang === 'bn' ? cat.label_bn : cat.label_en}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {filteredGlobals.map((tpl) => {
              const variantText = getVariantText(tpl, tplLang, lengthMode);
              const displayTitle = tplLang === 'bn' ? tpl.title_bn : tpl.title_en;
              const variantSelectionId = `${tpl.id}:${tplLang}_${lengthMode}`;

              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() =>
                    onSelect({
                      id: variantSelectionId,
                      title: displayTitle,
                      body: variantText,
                      isGlobal: true,
                      key: tpl.key,
                    })
                  }
                  className={`w-full text-left p-3.5 sm:p-4 rounded-2xl border transition-all cursor-pointer flex flex-col gap-2 ${
                    isDark
                      ? 'bg-slate-800/70 border-slate-700 hover:border-blue-500/60'
                      : 'bg-white border-slate-200/90 hover:border-[#2563EB] shadow-xs'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span
                      className={`text-xs sm:text-sm font-black font-noto truncate ${
                        isDark ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {displayTitle}
                    </span>
                    {renderSmsMeta(variantText, tplLang)}
                  </div>

                  <p
                    className={`text-xs font-medium font-noto whitespace-pre-line break-words leading-relaxed ${
                      isDark ? 'text-slate-300' : 'text-slate-600'
                    }`}
                  >
                    {variantText}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      ) : filteredCustoms.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {filteredCustoms.map((tmp) => {
            const plainBody = extractPlainSmsBody(tmp.body, tplLang, lengthMode);
            return (
              <div
                key={tmp.id}
                onClick={() =>
                  onSelect({
                    id: tmp.id,
                    title: tmp.title,
                    body: plainBody,
                    isGlobal: false,
                  })
                }
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect({
                      id: tmp.id,
                      title: tmp.title,
                      body: plainBody,
                      isGlobal: false,
                    });
                  }
                }}
                className={`p-3.5 sm:p-4 rounded-2xl border transition-all cursor-pointer flex flex-col gap-2 ${
                  isDark
                    ? 'bg-slate-800/70 border-slate-700 hover:border-blue-500/60'
                    : 'bg-white border-slate-200/90 hover:border-blue-300 shadow-xs'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p
                      className={`text-xs sm:text-sm font-black font-noto truncate ${
                        isDark ? 'text-white' : 'text-[#1E3A8A]'
                      }`}
                    >
                      {tmp.title}
                    </p>
                    <div className="mt-0.5">{renderSmsMeta(plainBody)}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onEditCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditCustom(tmp);
                        }}
                        className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                          isDark
                            ? 'bg-slate-700 text-slate-300 hover:text-white'
                            : 'bg-slate-100 text-slate-500 hover:text-[#2563EB]'
                        }`}
                        title={lang === 'bn' ? 'এডিট করুন' : 'Edit'}
                      >
                        <Edit3 size={13} />
                      </button>
                    )}
                    {onDeleteCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustom(tmp);
                        }}
                        className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                          isDark
                            ? 'bg-rose-950/60 text-rose-400 hover:bg-rose-900'
                            : 'bg-rose-50 text-rose-500 hover:bg-rose-100'
                        }`}
                        title={lang === 'bn' ? 'মুছুন' : 'Delete'}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                <p
                  className={`text-xs font-medium font-noto whitespace-pre-line break-words leading-relaxed ${
                    isDark ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  {plainBody}
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="py-10 px-4 text-center space-y-2.5">
          <div
            className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center ${
              isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-400'
            }`}
          >
            <BookOpen size={22} />
          </div>
          <p className={`text-sm font-black font-noto ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
            {lang === 'bn' ? 'আপনার নিজের কোনো টেমপ্লেট এখনো তৈরি করা হয়নি' : 'No custom templates created yet'}
          </p>
          <p className={`text-xs font-medium font-noto max-w-sm mx-auto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {lang === 'bn'
              ? 'উপরের "+ নতুন টেমপ্লেট" বাটনে ক্লিক করে নিজের টেমপ্লেট বানান অথবা "সিস্টেম টেমপ্লেট" ট্যাব থেকে রেডি টেমপ্লেট ব্যবহার করুন।'
              : 'Click "+ New Template" to create your own or switch to the System Templates tab.'}
          </p>
          {onCreateCustom && (
            <button
              type="button"
              onClick={onCreateCustom}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black font-noto cursor-pointer transition-colors"
            >
              <Plus size={14} />
              <span>{lang === 'bn' ? 'নতুন টেমপ্লেট তৈরি করুন' : 'Create Template'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default SmsReadyTemplatesPicker;
