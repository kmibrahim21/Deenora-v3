import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Search, X } from 'lucide-react';
import { Language, SMSTemplate } from 'types';
import { SmsTemplateCategory } from 'constants/defaultSmsTemplates';
import SmsReadyTemplatesPicker, { SelectedSmsTemplatePayload } from './SmsReadyTemplatesPicker';

export interface SmsTemplatePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  institutionName?: string;
  customTemplates: SMSTemplate[];
  globalDbTemplates?: any[];
  selectedId?: string | null;
  onSelect: (payload: SelectedSmsTemplatePayload) => void;
  defaultCategory?: 'all' | SmsTemplateCategory;
  isDark?: boolean;
  title?: string;
  onCreateCustom?: () => void;
}

const SmsTemplatePickerModal: React.FC<SmsTemplatePickerModalProps> = ({
  isOpen,
  onClose,
  lang,
  institutionName,
  customTemplates,
  globalDbTemplates = [],
  selectedId,
  onSelect,
  defaultCategory = 'all',
  isDark = false,
  title,
  onCreateCustom,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title || (lang === 'bn' ? 'এসএমএস টেমপ্লেট নির্বাচন করুন' : 'Select SMS Template')}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg max-h-[86vh] sm:max-h-[82vh] flex flex-col rounded-t-[1.75rem] sm:rounded-[1.75rem] border shadow-2xl overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
          <div className={`w-10 h-1 rounded-full ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} />
        </div>

        {/* Header */}
        <div
          className={`px-5 pt-4 pb-3.5 flex items-center justify-between gap-3 border-b ${
            isDark ? 'border-slate-800' : 'border-slate-100'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isDark ? 'bg-blue-500/15 text-blue-400' : 'bg-[#EAF4FF] text-[#2563EB]'
              }`}
            >
              <BookOpen size={20} />
            </div>
            <div className="min-w-0">
              <h3 className={`text-base font-black font-noto truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {title || (lang === 'bn' ? 'এসএমএস টেমপ্লেট নির্বাচন করুন' : 'Select SMS Template')}
              </h3>
              <p className={`text-xs font-medium font-noto truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn'
                  ? 'সিস্টেম বা নিজের টেমপ্লেট থেকে ১ ক্লিকে বেছে নিন'
                  : 'Tap any system or custom template to load'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              isDark
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-800'
            }`}
          >
            <X size={18} />
          </button>
        </div>

        {/* Search Input */}
        <div className="px-5 pt-3.5 pb-1">
          <div className="relative">
            <Search
              size={15}
              className={`absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'bn' ? 'টেমপ্লেট খুঁজুন...' : 'Search templates...'}
              className={`w-full h-11 pl-10 pr-9 rounded-xl border text-xs sm:text-sm font-semibold font-noto outline-none transition-colors ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500'
                  : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white'
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Picker Body */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          <SmsReadyTemplatesPicker
            lang={lang}
            institutionName={institutionName}
            customTemplates={customTemplates}
            globalDbTemplates={globalDbTemplates}
            selectedId={selectedId}
            defaultCategory={defaultCategory}
            compact
            isDark={isDark}
            searchQuery={searchQuery}
            onCreateCustom={
              onCreateCustom
                ? () => {
                    onClose();
                    onCreateCustom();
                  }
                : undefined
            }
            onSelect={(payload) => {
              onSelect(payload);
              onClose();
            }}
          />
        </div>

        {/* Footer */}
        <div
          className={`px-5 py-3 border-t flex items-center justify-end ${
            isDark ? 'border-slate-800 bg-slate-900/90' : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-xl text-xs font-black font-noto transition-colors cursor-pointer ${
              isDark
                ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};

export default SmsTemplatePickerModal;
