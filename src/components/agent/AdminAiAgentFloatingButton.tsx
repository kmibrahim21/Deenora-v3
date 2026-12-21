import React, { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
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

  if (!isAuthorized) return null;

  return (
    <>
      {!isOpen && (
        <div className="fixed bottom-24 right-4 sm:bottom-6 sm:right-6 z-40">
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            className={`px-3.5 py-2.5 rounded-full flex items-center gap-2 text-[13px] font-semibold font-solaiman transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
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
        onClose={() => setIsOpen(false)}
        madrasah={madrasah}
        profile={profile}
        lang={lang}
      />
    </>
  );
};

export default AdminAiAgentFloatingButton;
