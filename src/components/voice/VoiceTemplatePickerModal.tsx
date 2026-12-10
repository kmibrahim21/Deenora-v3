import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Globe,
  Lock,
  Mic,
  Pause,
  Play,
  Plus,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import { Language } from 'types';
import { globalAudioPlayer } from 'utils/audioPlayer';
import { toBnDigit } from 'utils/calendarUtils';

export interface VoiceTemplatePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  voices: any[];
  selectedVoiceId?: string | null;
  onSelect: (voice: any) => void;
  lang: Language;
  isDark?: boolean;
  title?: string;
  voiceDurations?: Record<string, number>;
  /** When true, only shows approved voices (e.g. Attendance & Settings). When false, pending voices appear disabled with a clear notice. */
  onlyApproved?: boolean;
  /** Optional action button shown inside empty "My Voice" tab or footer */
  onCreateNew?: () => void;
  createNewLabel?: string;
}

const isGlobalVoice = (v: any): boolean =>
  Boolean(v?.is_global || v?.institution_id === null || String(v?.provider_voice_name || '').startsWith('[GLOBAL] '));

const isApprovedVoice = (v: any): boolean =>
  (v?.admin_status || v?.status || 'approved') === 'approved';

const VoiceTemplatePickerModal: React.FC<VoiceTemplatePickerModalProps> = ({
  isOpen,
  onClose,
  voices,
  selectedVoiceId,
  onSelect,
  lang,
  isDark = false,
  title,
  voiceDurations = {},
  onlyApproved = false,
  onCreateNew,
  createNewLabel,
}) => {
  const [activeTab, setActiveTab] = useState<'system' | 'custom'>('system');
  const [searchQuery, setSearchQuery] = useState('');
  const [playingId, setPlayingId] = useState<string | null>(null);

  const visibleVoices = useMemo(() => {
    const list = Array.isArray(voices) ? voices : [];
    return list.filter((v) => {
      if (!v) return false;
      const st = v.admin_status || v.status || 'approved';
      if (st === 'rejected') return false;
      if (onlyApproved && st !== 'approved') return false;
      return true;
    });
  }, [voices, onlyApproved]);

  const systemVoices = useMemo(
    () => visibleVoices.filter((v) => isGlobalVoice(v)),
    [visibleVoices]
  );

  const customVoices = useMemo(
    () => visibleVoices.filter((v) => !isGlobalVoice(v)),
    [visibleVoices]
  );

  // Sync active tab smartly whenever modal opens
  useEffect(() => {
    if (!isOpen) {
      globalAudioPlayer.stop();
      setPlayingId(null);
      return;
    }

    setSearchQuery('');
    if (selectedVoiceId) {
      const matched = visibleVoices.find((v) => v.id === selectedVoiceId);
      if (matched) {
        setActiveTab(isGlobalVoice(matched) ? 'system' : 'custom');
        return;
      }
    }

    if (systemVoices.length > 0) {
      setActiveTab('system');
    } else if (customVoices.length > 0) {
      setActiveTab('custom');
    } else {
      setActiveTab('system');
    }
  }, [isOpen, selectedVoiceId, visibleVoices.length]);

  // Stop audio on unmount & support Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        globalAudioPlayer.stop();
        setPlayingId(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      globalAudioPlayer.stop();
    };
  }, [isOpen, onClose]);

  const currentTabVoices = activeTab === 'system' ? systemVoices : customVoices;

  const filteredVoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return currentTabVoices;
    return currentTabVoices.filter((v) =>
      String(v.title || '').toLowerCase().includes(q)
    );
  }, [currentTabVoices, searchQuery]);

  if (!isOpen) return null;

  const handleClose = () => {
    globalAudioPlayer.stop();
    setPlayingId(null);
    onClose();
  };

  const handleTogglePlay = (e: React.MouseEvent, voice: any) => {
    e.stopPropagation();
    const audioUrl = voice.file_url || voice.preview_url || voice.url;
    if (!audioUrl) return;
    globalAudioPlayer.toggle(
      voice.id,
      audioUrl,
      (isPlaying) => setPlayingId(isPlaying ? voice.id : null),
      () => setPlayingId(null)
    );
  };

  const handlePick = (voice: any) => {
    if (!isApprovedVoice(voice)) return;
    globalAudioPlayer.stop();
    setPlayingId(null);
    onSelect(voice);
    onClose();
  };

  const formatCount = (n: number) => (lang === 'bn' ? toBnDigit(n) : String(n));

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 animate-in fade-in duration-150"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={title || (lang === 'bn' ? 'ভয়েস নির্বাচন করুন' : 'Select Voice')}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg max-h-[86vh] sm:max-h-[82vh] flex flex-col rounded-t-[1.75rem] sm:rounded-[1.75rem] border shadow-2xl overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Mobile grab indicator */}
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
              <Volume2 size={20} />
            </div>
            <div className="min-w-0">
              <h3 className={`text-base font-black font-noto truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {title || (lang === 'bn' ? 'ভয়েস নির্বাচন করুন' : 'Select Voice')}
              </h3>
              <p className={`text-xs font-medium font-noto truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn'
                  ? 'প্লে করে শুনুন এবং ১ ক্লিকে সিলেক্ট করুন'
                  : 'Preview audio and tap to select'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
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

        {/* 2 Primary Tabs: System Voice vs My Voice */}
        <div className="px-5 pt-3.5 pb-2 space-y-3">
          <div
            role="tablist"
            className={`grid grid-cols-2 gap-1.5 p-1 rounded-2xl border ${
              isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200/80'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'system'}
              onClick={() => setActiveTab('system')}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'system'
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe size={15} className="shrink-0" />
              <span>{lang === 'bn' ? 'সিস্টেম ভয়েস' : 'System Voice'}</span>
              <span
                className={`text-[11px] font-bold tabular-nums ${
                  activeTab === 'system' ? 'text-blue-100' : isDark ? 'text-slate-400' : 'text-slate-400'
                }`}
              >
                ({formatCount(systemVoices.length)})
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'custom'}
              onClick={() => setActiveTab('custom')}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-[13px] font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'custom'
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mic size={15} className="shrink-0" />
              <span>{lang === 'bn' ? 'নিজের ভয়েস' : 'My Voice'}</span>
              <span
                className={`text-[11px] font-bold tabular-nums ${
                  activeTab === 'custom' ? 'text-blue-100' : isDark ? 'text-slate-400' : 'text-slate-400'
                }`}
              >
                ({formatCount(customVoices.length)})
              </span>
            </button>
          </div>

          {/* Compact Search Bar */}
          {currentTabVoices.length > 0 && (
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
                placeholder={
                  activeTab === 'system'
                    ? (lang === 'bn' ? 'সিস্টেম ভয়েস খুঁজুন...' : 'Search system voices...')
                    : (lang === 'bn' ? 'নিজের ভয়েস খুঁজুন...' : 'Search my voices...')
                }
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
          )}
        </div>

        {/* Voice List */}
        <div className="flex-1 overflow-y-auto px-5 py-2.5 space-y-2">
          {filteredVoices.length > 0 ? (
            filteredVoices.map((v) => {
              const approved = isApprovedVoice(v);
              const isSelected = selectedVoiceId === v.id;
              const isGlobal = isGlobalVoice(v);
              const isInternet = v.provider_status === 'internet_only';
              const duration = v.duration || voiceDurations[v.id];
              const audioUrl = v.file_url || v.preview_url || v.url;
              const isPlaying = playingId === v.id;

              return (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={approved ? 0 : -1}
                  aria-disabled={!approved}
                  onClick={() => handlePick(v)}
                  onKeyDown={(e) => {
                    if (approved && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handlePick(v);
                    }
                  }}
                  className={`w-full p-3.5 rounded-2xl border flex items-center gap-3 transition-all ${
                    !approved
                      ? isDark
                        ? 'bg-slate-800/40 border-slate-800 text-slate-500 opacity-75 cursor-not-allowed'
                        : 'bg-slate-50 border-slate-100 text-slate-400 opacity-75 cursor-not-allowed'
                      : isSelected
                        ? isDark
                          ? 'bg-blue-600/20 border-blue-500 text-white cursor-pointer'
                          : 'bg-[#EAF4FF] border-[#2563EB] text-[#1E3A8A] cursor-pointer'
                        : isDark
                          ? 'bg-slate-800/60 border-slate-800 hover:border-slate-700 text-slate-100 cursor-pointer'
                          : 'bg-white border-slate-200/80 hover:border-blue-300 hover:bg-slate-50/60 text-slate-900 cursor-pointer'
                  }`}
                >
                  {/* Inline Play/Pause Preview Button */}
                  {audioUrl ? (
                    <button
                      type="button"
                      onClick={(e) => handleTogglePlay(e, v)}
                      aria-label={isPlaying ? (lang === 'bn' ? 'থামান' : 'Pause') : (lang === 'bn' ? 'শুনুন' : 'Play')}
                      className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        isPlaying
                          ? 'bg-amber-500 text-white'
                          : isSelected
                            ? 'bg-[#2563EB] text-white'
                            : isDark
                              ? 'bg-slate-700 text-blue-300 hover:bg-slate-600'
                              : 'bg-slate-100 text-[#2563EB] hover:bg-blue-100'
                      }`}
                    >
                      {isPlaying ? <Pause size={17} /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
                    </button>
                  ) : (
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                        isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      {isGlobal ? <Globe size={17} /> : <Mic size={17} />}
                    </div>
                  )}

                  {/* Voice Title & Clean Unboxed Metadata */}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black font-noto truncate leading-snug">
                      {v.title}
                    </p>
                    <div
                      className={`flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] font-semibold font-noto mt-0.5 ${
                        isSelected
                          ? isDark
                            ? 'text-blue-200'
                            : 'text-blue-700'
                          : isDark
                            ? 'text-slate-400'
                            : 'text-slate-500'
                      }`}
                    >
                      <span>{isGlobal ? (lang === 'bn' ? 'সিস্টেম' : 'System') : (lang === 'bn' ? 'নিজের' : 'My Voice')}</span>
                      <span aria-hidden="true">·</span>
                      <span className={isInternet ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : ''}>
                        {isInternet ? (lang === 'bn' ? 'ইন্টারনেট (ফ্রি)' : 'Internet Free') : (lang === 'bn' ? 'জিএসএম' : 'GSM')}
                      </span>
                      {duration ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {lang === 'bn' ? `${toBnDigit(duration)} সেকেন্ড` : `${duration}s`}
                          </span>
                        </>
                      ) : null}
                    </div>
                    {!approved && (
                      <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 font-noto mt-1 flex items-center gap-1">
                        <Lock size={11} className="shrink-0" />
                        <span>
                          {lang === 'bn'
                            ? 'অনুমোদনের অপেক্ষায় — সুপার অ্যাডমিন অনুমোদন প্রয়োজন'
                            : 'Pending Super Admin approval'}
                        </span>
                      </p>
                    )}
                  </div>

                  {/* Selection Indicator */}
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                      isSelected
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : isDark
                          ? 'border-slate-600'
                          : 'border-slate-300'
                    }`}
                  >
                    {isSelected && <Check size={14} strokeWidth={3} />}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="py-10 px-4 text-center space-y-3">
              <div
                className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center ${
                  isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-400'
                }`}
              >
                {activeTab === 'system' ? <Globe size={22} /> : <Mic size={22} />}
              </div>
              <div className="space-y-1">
                <p className={`text-sm font-black font-noto ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                  {searchQuery.trim()
                    ? (lang === 'bn' ? 'খুঁজে পাওয়া যায়নি' : 'No matching voice found')
                    : activeTab === 'system'
                      ? (lang === 'bn' ? 'কোনো সিস্টেম ভয়েস নেই' : 'No system voices available')
                      : (lang === 'bn' ? 'আপনার প্রতিষ্ঠানের কোনো অনুমোদিত ভয়েস নেই' : 'No custom voices yet')}
                </p>
                <p className={`text-xs font-medium font-noto max-w-xs mx-auto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {activeTab === 'custom' && !searchQuery.trim()
                    ? (lang === 'bn'
                        ? 'আপনি চাইলে নতুন ভয়েস রেকর্ড/আপলোড করতে পারেন অথবা "সিস্টেম ভয়েস" ট্যাব থেকে রেডি ভয়েস ব্যবহার করতে পারেন।'
                        : 'Record or upload your own voice, or switch to the System Voice tab.')
                    : (lang === 'bn' ? 'অন্য ট্যাব বা ভিন্ন নাম দিয়ে চেষ্টা করুন।' : 'Try switching tabs or adjusting your search.')}
                </p>
              </div>
              {activeTab === 'custom' && onCreateNew && !searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onCreateNew();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black font-noto transition-colors cursor-pointer"
                >
                  <Plus size={15} />
                  <span>
                    {createNewLabel || (lang === 'bn' ? 'নতুন ভয়েস রেকর্ড / আপলোড করুন' : 'Record / Upload Voice')}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className={`px-5 py-3 border-t flex items-center justify-between gap-2 ${
            isDark ? 'border-slate-800 bg-slate-900/90' : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          {onCreateNew && activeTab === 'custom' && filteredVoices.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                handleClose();
                onCreateNew();
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                isDark
                  ? 'bg-slate-800 text-blue-400 hover:bg-slate-700'
                  : 'bg-[#EAF4FF] text-[#2563EB] hover:bg-blue-100'
              }`}
            >
              <Plus size={14} />
              <span>{createNewLabel || (lang === 'bn' ? 'নতুন ভয়েস যোগ করুন' : 'Add New Voice')}</span>
            </button>
          ) : (
            <span className={`text-[11px] font-semibold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {activeTab === 'system'
                ? (lang === 'bn' ? 'সিস্টেম রেডি ভয়েস' : 'System ready voices')
                : (lang === 'bn' ? 'আপনার প্রতিষ্ঠানের ভয়েস' : 'Your institution voices')}
            </span>
          )}

          <button
            type="button"
            onClick={handleClose}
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

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
};

export default VoiceTemplatePickerModal;
