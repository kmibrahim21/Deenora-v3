import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Edit3,
  Globe,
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
  /** Optional default category filter (e.g. 'attendance' in Attendance page) */
  defaultCategory?: 'all' | SmsTemplateCategory;
  /** Compact dropdown/list mode for Bulk SMS, SMSModal, Attendance */
  compact?: boolean;
  isDark?: boolean;
  hideCustomSection?: boolean;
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
  defaultCategory = 'all',
  compact = false,
  isDark = false,
  hideCustomSection = false,
}) => {
  const [tplLang, setTplLang] = useState<SmsTemplateLang>(lang === 'en' ? 'en' : 'bn');
  const [lengthMode, setLengthMode] = useState<SmsTemplateLengthMode>('short');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SmsTemplateCategory>(defaultCategory);

  const safeInstName =
    (institutionName || '').trim() || (tplLang === 'bn' ? 'প্রতিষ্ঠান' : 'Institution');

  const mergedGlobals = useMemo<GlobalSmsTemplateItem[]>(() => {
    const merged = mergeGlobalSmsTemplates(globalDbTemplates);
    return merged.length > 0 ? merged : DEFAULT_GLOBAL_SMS_TEMPLATES;
  }, [globalDbTemplates]);

  const filteredGlobals = useMemo(() => {
    if (compact) {
      // In compact selector mode, prioritize defaultCategory items first (e.g. attendance), then keep all accessible
      if (defaultCategory !== 'all') {
        const prioritized = mergedGlobals.filter((g) => g.category === defaultCategory);
        const others = mergedGlobals.filter((g) => g.category !== defaultCategory);
        return [...prioritized, ...others];
      }
      return mergedGlobals;
    }
    if (categoryFilter === 'all') return mergedGlobals;
    return mergedGlobals.filter((g) => g.category === categoryFilter);
  }, [mergedGlobals, categoryFilter, compact, defaultCategory]);

  const cleanCustomTemplates = useMemo(
    () =>
      (Array.isArray(customTemplates) ? customTemplates : []).filter(
        (t) => t && !t.is_global
      ),
    [customTemplates]
  );

  const renderSmsBadge = (rawBody: string, previewLang?: SmsTemplateLang, slim = false) => {
    const preview = ShortcodeService.getPreviewMessage(rawBody, safeInstName, previewLang);
    const info = getSmsLengthInfo(preview);
    const isSingle = info.parts <= 1;
    const isBnUi = lang === 'bn';
    const partsLabel = isBnUi ? `${toBnDigit(info.parts)} SMS` : `${info.parts} SMS`;
    const charsLabel = isBnUi ? `${toBnDigit(info.length)} অক্ষর` : `${info.length}ch`;

    return (
      <span
        className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-black shrink-0 tabular-nums whitespace-nowrap ${
          isSingle
            ? isDark
              ? 'bg-emerald-950/70 text-emerald-300'
              : 'bg-emerald-50 text-emerald-700'
            : isDark
              ? 'bg-amber-950/70 text-amber-300'
              : 'bg-amber-50 text-amber-700'
        }`}
      >
        {slim ? partsLabel : `${partsLabel} · ${charsLabel}`}
      </span>
    );
  };

  // COMPACT MODE: Clean, minimal 1-tap dropdown list (used in Bulk SMS, SMSModal, Attendance)
  if (compact) {
    return (
      <div className="space-y-2">
        {/* Ultra-compact single-row BN/EN + Short/Long switch */}
        <div
          className={`flex items-center justify-between gap-1.5 pb-2 border-b ${
            isDark ? 'border-slate-700/80' : 'border-slate-100'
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
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : isDark
                    ? 'text-slate-300'
                    : 'text-slate-600'
              }`}
            >
              {lang === 'bn' ? 'লং' : 'Long'}
            </button>
          </div>
        </div>

        {/* Clean scrollable 1-tap list */}
        <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 pr-0.5">
          {!hideCustomSection && cleanCustomTemplates.length > 0 && (
            <div className="pb-1.5">
              <p className="px-2 py-1 text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">
                {lang === 'bn' ? 'নিজের টেমপ্লেট' : 'My Templates'}
              </p>
              <div className="space-y-0.5">
                {cleanCustomTemplates.map((tmp) => {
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
                      className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                        isSelected
                          ? isDark
                            ? 'bg-blue-900/40 text-blue-300'
                            : 'bg-blue-50 text-[#1E3A8A]'
                          : isDark
                            ? 'hover:bg-slate-800 text-slate-200'
                            : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black font-noto truncate flex items-center gap-1.5 min-w-0">
                          {isSelected && <Check size={12} className="text-[#2563EB] shrink-0" />}
                          <span className="truncate">{tmp.title}</span>
                        </span>
                        {renderSmsBadge(plainBody, undefined, true)}
                      </div>
                      <p
                        className={`text-[11px] font-medium font-noto truncate mt-0.5 ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        {plainBody.replace(/\n+/g, ' • ')}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className={cleanCustomTemplates.length > 0 && !hideCustomSection ? 'pt-1.5' : ''}>
            <p className="px-2 py-1 text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">
              {lang === 'bn' ? 'রেডি টেমপ্লেট' : 'Ready Templates'}
            </p>
            <div className="space-y-0.5">
              {filteredGlobals.map((tpl) => {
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
                    className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                      isSelected
                        ? isDark
                          ? 'bg-emerald-900/35 text-emerald-300'
                          : 'bg-emerald-50 text-emerald-900'
                        : isDark
                          ? 'hover:bg-slate-800 text-slate-200'
                          : 'hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black font-noto truncate flex items-center gap-1.5 min-w-0">
                        {isSelected && <Check size={12} className="text-emerald-600 shrink-0" />}
                        <span className="truncate">{displayTitle}</span>
                      </span>
                      {renderSmsBadge(variantText, tplLang, true)}
                    </div>
                    <p
                      className={`text-[11px] font-medium font-noto truncate mt-0.5 ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {variantText.replace(/\n+/g, ' • ')}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // FULL PAGE MODE (used in WalletSMS -> Templates tab): Mobile-first responsive cards
  return (
    <div className="space-y-4">
      {/* Mobile-responsive controls: 2 clean segmented switches + single-line scrollable categories */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-between gap-2">
          {/* Language Tabs */}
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

          {/* Short vs Long Switcher */}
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
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : isDark
                    ? 'text-slate-300'
                    : 'text-slate-600'
              }`}
            >
              {lang === 'bn' ? 'লং ভার্সন' : 'Long'}
            </button>
          </div>
        </div>

        {/* Single-line horizontally scrollable category filter on mobile */}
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

      {/* Section 1: Institution Custom Templates */}
      {!hideCustomSection && cleanCustomTemplates.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 px-1">
            <BookOpen size={14} className="text-[#2563EB]" />
            <h5
              className={`text-xs font-black font-noto ${
                isDark ? 'text-slate-200' : 'text-[#1E3A8A]'
              }`}
            >
              {lang === 'bn'
                ? `নিজের কাস্টম টেমপ্লেট (${toBnDigit(cleanCustomTemplates.length)})`
                : `My Custom Templates (${cleanCustomTemplates.length})`}
            </h5>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {cleanCustomTemplates.map((tmp) => {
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
                      <div className="mt-1">{renderSmsBadge(plainBody)}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {onEditCustom && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditCustom(tmp);
                          }}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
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
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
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
        </div>
      )}

      {/* Section 2: Ready Global System Templates */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-1.5">
            <Globe size={14} className="text-emerald-600" />
            <h5
              className={`text-xs font-black font-noto ${
                isDark ? 'text-slate-200' : 'text-slate-800'
              }`}
            >
              {lang === 'bn' ? 'রেডি সিস্টেম টেমপ্লেট' : 'Ready System Templates'}
            </h5>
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
                    ? 'bg-slate-800/70 border-slate-700 hover:border-emerald-500/60'
                    : 'bg-white border-slate-200/90 hover:border-emerald-400 shadow-xs'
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
                  {renderSmsBadge(variantText, tplLang)}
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
    </div>
  );
};

export default SmsReadyTemplatesPicker;
