import React, { useCallback, useMemo, useState } from 'react';
import { Mic, Sparkles } from 'lucide-react';
import { Institution, Profile, Language } from '../../types';
import AdminAiAgentDrawer from './AdminAiAgentDrawer';

interface AdminAiAgentFloatingButtonProps {
  madrasah: Institution | null;
  profile: Profile | null;
  lang: Language;
}

export const AdminAiAgentFloatingButton: React.FC<AdminAiAgentFloatingButtonProps> = ({
  madrasah,
  profile,
  lang
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [initialMinimized, setInitialMinimized] = useState(false);
  const [autoStartVoice, setAutoStartVoice] = useState(false);
  const isDark = madrasah?.theme === 'dark';

  const parsedConfig = useMemo(() => {
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch {
        config = {};
      }
    }
    return config || {};
  }, [madrasah?.config_json]);

  // Show for Super Admin, Manager, or Institution Admin when ai_voice_autopilot is enabled
  const role = profile?.role;
  const isAuthorized =
    role === 'super_admin' ||
    role === 'manager' ||
    (role === 'madrasah_admin' && parsedConfig?.modules?.ai_voice_autopilot === true);

  const handleOpenPopup = useCallback(() => {
    setInitialMinimized(false);
    setAutoStartVoice(false);
    setIsOpen(true);
  }, []);

  const handleStartDirectVoice = useCallback(() => {
    setInitialMinimized(true);
    setAutoStartVoice(true);
    setIsOpen(true);
  }, []);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setInitialMinimized(false);
    setAutoStartVoice(false);
  }, []);

  const handleAutoStartConsumed = useCallback(() => {
    setAutoStartVoice(false);
  }, []);

  if (!isAuthorized) return null;

  return (
    <>
      {!isOpen && (
        <div
          data-deenora-agent-ui="true"
          className="fixed bottom-24 right-4 sm:bottom-6 sm:right-6 z-40 flex items-center gap-1.5"
        >
          {/* Quick Direct Hands-Free Voice Pill Launcher */}
          <button
            type="button"
            onClick={handleStartDirectVoice}
            className={`min-h-[40px] min-w-[40px] w-10 h-10 rounded-full flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
              isDark
                ? 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 shadow-lg shadow-black/40 focus-visible:ring-zinc-400'
                : 'bg-white hover:bg-zinc-50 text-zinc-900 border border-zinc-200 shadow-lg shadow-black/10 focus-visible:ring-zinc-600'
            }`}
            title="সরাসরি ভয়েস মোড চালু করুন"
            aria-label="Start hands-free voice assistant"
          >
            <Mic size={16} />
          </button>

          {/* Main AI Assistant Popup Launcher */}
          <button
            type="button"
            onClick={handleOpenPopup}
            className={`min-h-[40px] px-3.5 py-2 rounded-full flex items-center gap-2 text-[13px] font-semibold font-solaiman transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
              isDark
                ? 'bg-zinc-100 hover:bg-white text-zinc-900 border border-zinc-200 shadow-lg shadow-black/40 focus-visible:ring-zinc-400'
                : 'bg-zinc-900 hover:bg-zinc-800 text-white border border-zinc-800 shadow-lg shadow-black/15 focus-visible:ring-zinc-600'
            }`}
            title="Deenora AI সহকারী"
            aria-label="Open Deenora AI Assistant"
          >
            <Sparkles size={15} className="shrink-0" />
            <span>AI সহকারী</span>
          </button>
        </div>
      )}

      <AdminAiAgentDrawer
        isOpen={isOpen}
        onClose={handleClose}
        madrasah={madrasah}
        profile={profile}
        lang={lang}
        initialMinimized={initialMinimized}
        autoStartVoice={autoStartVoice}
        onAutoStartConsumed={handleAutoStartConsumed}
      />
    </>
  );
};

export default AdminAiAgentFloatingButton;
