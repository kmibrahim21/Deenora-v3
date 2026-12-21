import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Send,
  X,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Key,
  Settings2,
  Trash2,
  Eye,
  EyeOff,
  ExternalLink,
  RefreshCw,
  HelpCircle,
  Check,
  Copy,
  Info,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Maximize2,
  Minimize2,
  Phone,
  PhoneOff,
  Volume2,
  VolumeX
} from 'lucide-react';
import { Institution, Profile, Language } from '../../types';
import mascotLogo from '../../assets/images/deenora_ai_logo_1791022053953.jpg';
import mascotThinking from '../../assets/images/deenora_ai_thinking_1791022076160.jpg';
import mascotSuccess from '../../assets/images/deenora_ai_success_1791022108521.jpg';
import AnimatedTypingMascot from './AnimatedTypingMascot';
import { getAuthHeaders } from '../../supabase';
import type { AutopilotPayload } from './VisualAutopilotOverlay';

// Local Web Speech API structural typings (safe across all TS lib configs)
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const getSpeechRecognitionConstructor = (): (new () => SpeechRecognitionInstance) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

const cleanTextForSpeech = (raw: string): string => {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/[#_~>•|]/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[✅❌⚠️📝💰📊📢👨‍🏫✨⚡🎙️🔊🔇🎉📌]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

// ========================================================
// 3D MASCOT AVATAR COMPONENT
// ========================================================
interface DeenoraMascotAvatarProps {
  size?: number;
  thinking?: boolean;
  success?: boolean;
  className?: string;
}

export const DeenoraMascotAvatar: React.FC<DeenoraMascotAvatarProps> = ({
  size = 32,
  thinking = false,
  success = false,
  className = ''
}) => {
  const imgSrc = thinking ? mascotThinking : success ? mascotSuccess : mascotLogo;
  return (
    <div
      className={`relative rounded-full overflow-hidden border border-indigo-400/30 shadow-md shrink-0 transition-all ${thinking ? 'ring-2 ring-cyan-400 animate-pulse' : ''} ${className}`}
      style={{ width: size, height: size }}
    >
      <img
        src={imgSrc}
        alt="Deenora AI Mascot"
        className="w-full h-full object-cover"
      />
    </div>
  );
};

// ========================================================
// ANIMATED "DEENORA SPARK" SVG LOGO COMPONENT
// ========================================================
interface DeenoraSparkLogoProps {
  size?: number;
  thinking?: boolean;
  isDark?: boolean;
  className?: string;
}

export const DeenoraSparkLogo: React.FC<DeenoraSparkLogoProps> = ({
  size = 32,
  thinking = false,
  isDark = true,
  className = ''
}) => {
  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${thinking ? 'deenora-thinking' : ''} ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible"
      >
        <defs>
          <radialGradient id={`sparkOrbGrad-${size}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="50%" stopColor="#6366F1" />
            <stop offset="100%" stopColor={isDark ? '#0F172A' : '#1E293B'} />
          </radialGradient>
          <linearGradient id={`ringGrad1-${size}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#6366F1" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id={`ringGrad2-${size}`} x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#A3E635" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#6366F1" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        <circle cx="50" cy="18" r="2.5" fill="#22D3EE" className="animate-pulse opacity-75" />
        <circle cx="78" cy="45" r="2" fill="#A3E635" className="animate-pulse opacity-70" style={{ animationDelay: '0.8s' }} />
        <circle cx="24" cy="65" r="1.8" fill="#6366F1" className="animate-pulse opacity-80" style={{ animationDelay: '1.4s' }} />

        <ellipse
          cx="50"
          cy="50"
          rx="42"
          ry="16"
          stroke={`url(#ringGrad1-${size})`}
          strokeWidth="2"
          fill="none"
          strokeDasharray="18 8"
          style={{
            animation: thinking ? 'spinClockwise 3s linear infinite' : 'spinClockwise 12s linear infinite',
            transformOrigin: '50px 50px'
          }}
        />

        <ellipse
          cx="50"
          cy="50"
          rx="40"
          ry="18"
          stroke={`url(#ringGrad2-${size})`}
          strokeWidth="1.8"
          fill="none"
          strokeDasharray="24 10"
          transform="rotate(45 50 50)"
          style={{
            animation: thinking ? 'spinCounterClockwise 4.5s linear infinite' : 'spinCounterClockwise 18s linear infinite',
            transformOrigin: '50px 50px'
          }}
        />

        <circle
          cx="50"
          cy="50"
          r="22"
          fill={`url(#sparkOrbGrad-${size})`}
          style={{
            animation: thinking ? 'coreThinkingPulse 0.8s ease-in-out infinite' : 'coreGlowPulse 2.4s ease-in-out infinite',
            transformOrigin: '50px 50px'
          }}
        />
        <circle cx="45" cy="45" r="8" fill="#FFFFFF" opacity="0.45" filter="blur(2px)" />
      </svg>
    </div>
  );
};

// ========================================================
// MESSAGE PAYLOAD INTERFACES
// ========================================================
export type MessageType =
  | 'text'
  | 'tool_timeline'
  | 'confirmation'
  | 'result'
  | 'clarification'
  | 'error'
  | 'quota_exceeded';

export interface MessagePayload {
  id: string;
  role: 'user' | 'ai';
  type: MessageType;
  text?: string;
  steps?: Array<{ label: string; status: 'working' | 'done'; detail?: string }>;
  summary?: string;
  call?: any;
  title?: string;
  rows?: Array<[string, string]>;
  question?: string;
  options?: Array<{ id: string; label: string }>;
  message?: string;
  time: string;
}

interface AdminAiAgentDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  madrasah: Institution | null;
  profile: Profile | null;
  lang: Language;
}

const QUICK_SUGGESTIONS = [
  '💰 আজকের ফি কালেকশন কত?',
  '📝 নতুন ছাত্র ভর্তি করো',
  '📢 আগামীকালের নোটিশ দাও',
  '📊 দশম শ্রেণির হাজিরা দেখাও',
  '👨‍🏫 সকল শিক্ষকের তালিকা দেখাও'
];

export const AdminAiAgentDrawer: React.FC<AdminAiAgentDrawerProps> = ({
  isOpen,
  onClose,
  madrasah,
  profile
}) => {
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

  const isPlatformAdmin = profile?.role === 'super_admin' || profile?.role === 'manager';
  const isAuthorized =
    isPlatformAdmin ||
    (profile?.role === 'madrasah_admin' && parsedConfig?.modules?.ai_voice_autopilot === true);

  const [activeTab, setActiveTab] = useState<'chat' | 'settings'>('chat');
  const [isDocked, setIsDocked] = useState(false);

  // Chat State
  const [messages, setMessages] = useState<MessagePayload[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastPendingCall, setLastPendingCall] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Live Voice Call & Autopilot State
  const [voiceCallActive, setVoiceCallActive] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [autopilotRunning, setAutopilotRunning] = useState(false);
  const [autopilotLabel, setAutopilotLabel] = useState('');

  // Settings State (Super Admin & Manager only)
  const [agentStatus, setAgentStatus] = useState<{
    mode: 'byok' | 'shared';
    has_custom_key: boolean;
    masked_key: string;
    shared_usage?: {
      today_used: number;
      daily_cap: number;
      remaining: number;
    };
  }>({
    mode: 'shared',
    has_custom_key: false,
    masked_key: ''
  });

  const [inputApiKey, setInputApiKey] = useState('');
  const [showKeyText, setShowKeyText] = useState(false);
  const [keySaveLoading, setKeySaveLoading] = useState(false);
  const [confirmingKeyDelete, setConfirmingKeyDelete] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Refs to avoid stale closures in SpeechRecognition / SpeechSynthesis callbacks
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const accumulatedTranscriptRef = useRef('');
  const voiceCallActiveRef = useRef(false);
  const isMicMutedRef = useRef(false);
  const isSpeakerMutedRef = useRef(false);
  const isAiSpeakingRef = useRef(false);
  const loadingRef = useRef(false);
  const sendMessageRef = useRef<(msgText?: string, confirmedCallPayload?: any, viaVoice?: boolean) => Promise<void>>(
    async () => {}
  );

  useEffect(() => {
    voiceCallActiveRef.current = voiceCallActive;
  }, [voiceCallActive]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);

  useEffect(() => {
    isAiSpeakingRef.current = isAiSpeaking;
  }, [isAiSpeaking]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Never allow madrasah_admin into settings tab
  useEffect(() => {
    if (!isPlatformAdmin && activeTab !== 'chat') {
      setActiveTab('chat');
    }
  }, [isPlatformAdmin, activeTab]);

  // Track visual autopilot active status
  useEffect(() => {
    const handleAutopilotStatus = (event: Event) => {
      const customEvent = event as CustomEvent<{ active?: boolean; label?: string }>;
      setAutopilotRunning(Boolean(customEvent.detail?.active));
      setAutopilotLabel(customEvent.detail?.label || '');
    };
    window.addEventListener('deenora:autopilot-status', handleAutopilotStatus);
    return () => {
      window.removeEventListener('deenora:autopilot-status', handleAutopilotStatus);
    };
  }, []);

  const clearVoiceTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopRecognitionInternal = useCallback(() => {
    clearVoiceTimers();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if already stopped
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, [clearVoiceTimers]);

  const startRecognitionInternal = useCallback(() => {
    if (!voiceCallActiveRef.current || isMicMutedRef.current || isAiSpeakingRef.current || loadingRef.current) {
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setVoiceNotice('আপনার ব্রাউজারে লাইভ ভয়েস ইনপুট সমর্থিত নয়। অনুগ্রহ করে Chrome বা Edge ব্যবহার করুন অথবা নিচে টাইপ করুন।');
      setVoiceCallActive(false);
      voiceCallActiveRef.current = false;
      return;
    }

    stopRecognitionInternal();

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'bn-BD';
      recognition.continuous = true;
      recognition.interimResults = true;

      accumulatedTranscriptRef.current = '';
      setLiveTranscript('');

      recognition.onstart = () => {
        setIsListening(true);
        setVoiceNotice(null);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalText = '';
        let interimText = '';

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            finalText += `${text} `;
          } else {
            interimText += text;
          }
        }

        const combined = `${finalText}${interimText}`.trim();
        accumulatedTranscriptRef.current = combined;
        setLiveTranscript(combined);

        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }

        if (combined.length > 0 && voiceCallActiveRef.current && !loadingRef.current) {
          silenceTimerRef.current = window.setTimeout(() => {
            const toSend = accumulatedTranscriptRef.current.trim();
            if (!toSend || loadingRef.current || !voiceCallActiveRef.current) return;
            accumulatedTranscriptRef.current = '';
            setLiveTranscript('');
            stopRecognitionInternal();
            void sendMessageRef.current(toSend, null, true);
          }, 1650);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceNotice('মাইক্রোফোনের অনুমতি পাওয়া যায়নি। ব্রাউজার সেটিংস থেকে মাইক্রোফোন চালু করে আবার চেষ্টা করুন।');
          setVoiceCallActive(false);
          voiceCallActiveRef.current = false;
          stopRecognitionInternal();
          return;
        }
        if (event.error === 'audio-capture') {
          setVoiceNotice('কোনো মাইক্রোফোন পাওয়া যায়নি। ডিভাইসের মাইক্রোফোন সংযোগ পরীক্ষা করুন।');
          setVoiceCallActive(false);
          voiceCallActiveRef.current = false;
          stopRecognitionInternal();
        }
      };

      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;

        // If user finished speaking and left buffered text, flush it cleanly
        const pendingText = accumulatedTranscriptRef.current.trim();
        if (pendingText && voiceCallActiveRef.current && !loadingRef.current && !isAiSpeakingRef.current) {
          accumulatedTranscriptRef.current = '';
          setLiveTranscript('');
          clearVoiceTimers();
          void sendMessageRef.current(pendingText, null, true);
          return;
        }

        // Auto-resume continuous listening if still in an active unmuted call
        if (voiceCallActiveRef.current && !isMicMutedRef.current && !isAiSpeakingRef.current && !loadingRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            startRecognitionInternal();
          }, 280);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setVoiceNotice('ভয়েস রিকগনিশন শুরু করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      setIsListening(false);
    }
  }, [clearVoiceTimers, stopRecognitionInternal]);

  const stopAllSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore TTS cancel errors
      }
    }
    setIsAiSpeaking(false);
    isAiSpeakingRef.current = false;
  }, []);

  const speakBangla = useCallback(
    (rawText: string) => {
      const cleaned = cleanTextForSpeech(rawText);
      if (!cleaned) {
        if (voiceCallActiveRef.current && !isMicMutedRef.current) {
          startRecognitionInternal();
        }
        return;
      }

      if (
        !voiceCallActiveRef.current ||
        isSpeakerMutedRef.current ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        if (voiceCallActiveRef.current && !isMicMutedRef.current) {
          startRecognitionInternal();
        }
        return;
      }

      // Pause STT before speaking so mic does not echo-capture AI speech
      stopRecognitionInternal();
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }

      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.lang = 'bn-BD';
      utterance.rate = 1.02;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const bnVoice =
        voices.find((v) => v.lang.toLowerCase() === 'bn-bd') ||
        voices.find((v) => v.lang.toLowerCase() === 'bn-in') ||
        voices.find((v) => v.lang.toLowerCase().startsWith('bn'));
      if (bnVoice) {
        utterance.voice = bnVoice;
      }

      const finishSpeaking = () => {
        setIsAiSpeaking(false);
        isAiSpeakingRef.current = false;
        if (voiceCallActiveRef.current && !isMicMutedRef.current && !loadingRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            startRecognitionInternal();
          }, 260);
        }
      };

      utterance.onstart = () => {
        setIsAiSpeaking(true);
        isAiSpeakingRef.current = true;
      };
      utterance.onend = finishSpeaking;
      utterance.onerror = finishSpeaking;

      setIsAiSpeaking(true);
      isAiSpeakingRef.current = true;
      window.speechSynthesis.speak(utterance);
    },
    [startRecognitionInternal, stopRecognitionInternal]
  );

  const endVoiceCall = useCallback(() => {
    voiceCallActiveRef.current = false;
    setVoiceCallActive(false);
    setIsMicMuted(false);
    isMicMutedRef.current = false;
    accumulatedTranscriptRef.current = '';
    setLiveTranscript('');
    stopRecognitionInternal();
    stopAllSpeech();
  }, [stopAllSpeech, stopRecognitionInternal]);

  const startVoiceCall = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setVoiceNotice('আপনার ব্রাউজারে লাইভ ভয়েস কল সমর্থিত নয়। অনুগ্রহ করে Chrome বা Edge ব্যবহার করুন অথবা নিচে বাংলায় টাইপ করুন।');
      return;
    }
    setActiveTab('chat');
    setVoiceNotice(null);
    setIsMicMuted(false);
    isMicMutedRef.current = false;
    voiceCallActiveRef.current = true;
    setVoiceCallActive(true);
    stopAllSpeech();
    startRecognitionInternal();
  }, [startRecognitionInternal, stopAllSpeech]);

  const toggleVoiceCall = useCallback(() => {
    if (voiceCallActiveRef.current) {
      endVoiceCall();
    } else {
      startVoiceCall();
    }
  }, [endVoiceCall, startVoiceCall]);

  const toggleMicMute = useCallback(() => {
    const nextMuted = !isMicMutedRef.current;
    isMicMutedRef.current = nextMuted;
    setIsMicMuted(nextMuted);
    if (nextMuted) {
      stopRecognitionInternal();
    } else if (voiceCallActiveRef.current && !isAiSpeakingRef.current && !loadingRef.current) {
      startRecognitionInternal();
    }
  }, [startRecognitionInternal, stopRecognitionInternal]);

  const toggleSpeakerMute = useCallback(() => {
    const nextMuted = !isSpeakerMutedRef.current;
    isSpeakerMutedRef.current = nextMuted;
    setIsSpeakerMuted(nextMuted);
    if (nextMuted) {
      stopAllSpeech();
      if (voiceCallActiveRef.current && !isMicMutedRef.current && !loadingRef.current) {
        startRecognitionInternal();
      }
    }
  }, [startRecognitionInternal, stopAllSpeech]);

  const handleFlushVoiceTranscript = useCallback(() => {
    const toSend = accumulatedTranscriptRef.current.trim();
    if (!toSend || loadingRef.current) return;
    accumulatedTranscriptRef.current = '';
    setLiveTranscript('');
    stopRecognitionInternal();
    void sendMessageRef.current(toSend, null, true);
  }, [stopRecognitionInternal]);

  const handleCloseDrawer = useCallback(() => {
    endVoiceCall();
    setIsDocked(false);
    onClose();
  }, [endVoiceCall, onClose]);

  // Cleanup when drawer closes or unmounts
  useEffect(() => {
    if (!isOpen) {
      endVoiceCall();
      setIsDocked(false);
    }
  }, [isOpen, endVoiceCall]);

  useEffect(() => {
    return () => {
      voiceCallActiveRef.current = false;
      stopRecognitionInternal();
      stopAllSpeech();
    };
  }, [stopAllSpeech, stopRecognitionInternal]);

  const fetchAgentStatus = useCallback(async () => {
    if (!madrasah?.id || !isAuthorized) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/agent/settings/status?instituteId=${madrasah.id}`, { headers });
      if (res.ok) {
        const data = await res.json();
        setAgentStatus(data);
      }
    } catch (e) {
      console.error('Failed to fetch agent settings status:', e);
    }
  }, [madrasah?.id, isAuthorized]);

  useEffect(() => {
    if (isOpen && madrasah?.id && isAuthorized) {
      fetchAgentStatus();
    }
  }, [isOpen, madrasah?.id, isAuthorized, fetchAgentStatus]);

  useEffect(() => {
    if (!isDocked) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, isDocked]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Main Send Function conforming to API Contract + Autopilot + Voice Mode
  const handleSendMessage = useCallback(
    async (msgText?: string, confirmedCallPayload?: any, viaVoice?: boolean) => {
      const textToSend = (msgText !== undefined ? msgText : inputMessage).trim();
      if (!textToSend && !confirmedCallPayload) return;

      const useVoiceMode = Boolean(viaVoice || voiceCallActiveRef.current);
      const timeNow = new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' });

      if (useVoiceMode) {
        stopRecognitionInternal();
        stopAllSpeech();
      }

      if (textToSend) {
        const userMsg: MessagePayload = {
          id: `u-${Date.now()}`,
          role: 'user',
          type: 'text',
          text: textToSend,
          time: timeNow
        };
        setMessages((prev) => [...prev, userMsg]);
        if (msgText === undefined) {
          setInputMessage('');
        }
      }

      setLoading(true);
      loadingRef.current = true;

      try {
        const historyPayload = messages
          .map((m) => ({
            role:
              (m.role as string) === 'ai' ||
              (m.role as string) === 'assistant' ||
              (m.role as string) === 'model'
                ? 'model'
                : 'user',
            text: (m.text || m.summary || m.message || '').trim()
          }))
          .filter((m) => m.text.length > 0)
          .slice(-10);

        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/agent/chat', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            instituteId: madrasah?.id || profile?.institution_id,
            adminName: profile?.full_name || madrasah?.name || 'Admin',
            message: textToSend,
            history: historyPayload,
            confirmedCall: confirmedCallPayload || null,
            voiceMode: useVoiceMode
          })
        });

        const data = await res.json();

        if (res.status === 429 || data.error === 'QUOTA_EXCEEDED') {
          setQuotaExceeded(true);
          const quotaText = isPlatformAdmin
            ? 'আজকের free limit শেষ। Settings-এ নিজের API key বসিয়ে unlimited ব্যবহার করো।'
            : 'আজকের দৈনিক AI ব্যবহারের সীমা শেষ হয়েছে। আগামীকাল আবার চেষ্টা করুন।';
          const quotaMsg: MessagePayload = {
            id: `q-${Date.now()}`,
            role: 'ai',
            type: 'quota_exceeded',
            message: quotaText,
            time: timeNow
          };
          setMessages((prev) => [...prev, quotaMsg]);
          if (useVoiceMode) speakBangla(quotaText);
          return;
        }

        // Format payload according to API contract shape
        let aiMsg: MessagePayload;
        let spokenReply = '';

        if (data.confirmation_required) {
          setLastPendingCall(data.confirmation_call);
          spokenReply = data.reply || 'কাজটি নিশ্চিত করতে হ্যাঁ চাপুন।';
          aiMsg = {
            id: `c-${Date.now()}`,
            role: 'ai',
            type: 'confirmation',
            summary: data.reply,
            call: data.confirmation_call,
            time: timeNow
          };
        } else if (data.type === 'tool_timeline') {
          aiMsg = {
            id: `t-${Date.now()}`,
            role: 'ai',
            type: 'tool_timeline',
            steps: data.steps || [],
            time: timeNow
          };
        } else if (data.type === 'result') {
          spokenReply = data.text || data.title || 'কাজটি সম্পন্ন হয়েছে।';
          aiMsg = {
            id: `r-${Date.now()}`,
            role: 'ai',
            type: 'result',
            title: data.title || '✅ জমা সম্পন্ন',
            rows: data.rows || [],
            text: data.text || '',
            time: timeNow
          };
        } else if (data.type === 'clarification') {
          spokenReply = data.question || '';
          aiMsg = {
            id: `cl-${Date.now()}`,
            role: 'ai',
            type: 'clarification',
            question: data.question || '',
            options: data.options || [],
            time: timeNow
          };
        } else if (data.type === 'error' || data.error) {
          spokenReply = data.message || data.error || 'একটি সমস্যা দেখা দিয়েছে।';
          aiMsg = {
            id: `e-${Date.now()}`,
            role: 'ai',
            type: 'error',
            message: spokenReply,
            time: timeNow
          };
        } else {
          spokenReply = data.reply || data.text || 'কাজটি সম্পন্ন হয়েছে ✅';
          aiMsg = {
            id: `m-${Date.now()}`,
            role: 'ai',
            type: 'text',
            text: spokenReply,
            time: timeNow
          };
        }

        setMessages((prev) => [...prev, aiMsg]);

        // Trigger In-App Visual Autopilot & auto-dock drawer so user watches cursor live
        if (data.autopilot && data.autopilot.target_view) {
          const autopilotPayload: AutopilotPayload = data.autopilot;
          setIsDocked(true);
          window.dispatchEvent(
            new CustomEvent('deenora:run-autopilot', { detail: autopilotPayload })
          );
        }

        // Speak short Bangla voice-over during active voice call
        if (useVoiceMode && spokenReply) {
          speakBangla(spokenReply);
        } else if (useVoiceMode && voiceCallActiveRef.current && !isMicMutedRef.current) {
          startRecognitionInternal();
        }

        // Refresh status if usage changed in shared mode
        if (agentStatus.mode === 'shared') {
          fetchAgentStatus();
        }
      } catch (err: any) {
        console.error('Agent chat error:', err);
        const errText = 'দুঃখিত, সংযোগে সমস্যা হয়েছে। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে পুনরায় চেষ্টা করুন।';
        const errMsg: MessagePayload = {
          id: `err-${Date.now()}`,
          role: 'ai',
          type: 'error',
          message: errText,
          time: timeNow
        };
        setMessages((prev) => [...prev, errMsg]);
        if (useVoiceMode) speakBangla(errText);
      } finally {
        setLoading(false);
        loadingRef.current = false;
      }
    },
    [
      agentStatus.mode,
      fetchAgentStatus,
      inputMessage,
      isPlatformAdmin,
      madrasah?.id,
      madrasah?.name,
      messages,
      profile?.full_name,
      profile?.institution_id,
      speakBangla,
      startRecognitionInternal,
      stopAllSpeech,
      stopRecognitionInternal
    ]
  );

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleConfirmAction = () => {
    if (!lastPendingCall) return;
    const lastUserText = messages.filter((m) => m.role === 'user').slice(-1)[0]?.text || '';
    void handleSendMessage(lastUserText, lastPendingCall);
    setLastPendingCall(null);
  };

  const handleCancelAction = () => {
    setLastPendingCall(null);
    const cancelMsg: MessagePayload = {
      id: `cancel-${Date.now()}`,
      role: 'ai',
      type: 'text',
      text: '— কাজটি বাতিল করা হয়েছে —',
      time: new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, cancelMsg]);
  };

  const handleSaveApiKey = async () => {
    if (!isPlatformAdmin || !inputApiKey.trim() || !madrasah?.id) return;

    setKeySaveLoading(true);
    setKeyFeedback(null);

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/agent/settings/key', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instituteId: madrasah.id,
          apiKey: inputApiKey.trim()
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setKeyFeedback({ type: 'success', msg: 'API Key সফলভাবে যুক্ত ও যাচাই হয়েছে ✅' });
        setInputApiKey('');
        setQuotaExceeded(false);
        fetchAgentStatus();
      } else {
        setKeyFeedback({ type: 'error', msg: data.error || 'Key টি সঠিক নয় বা মেয়াদ উত্তীর্ণ।' });
      }
    } catch {
      setKeyFeedback({ type: 'error', msg: 'সার্ভারে সংযোগ বিচ্ছিন্ন হয়েছে।' });
    } finally {
      setKeySaveLoading(false);
    }
  };

  const handleDeleteApiKey = async () => {
    if (!isPlatformAdmin || !madrasah?.id) return;

    setKeySaveLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/agent/settings/key?instituteId=${madrasah.id}`, {
        method: 'DELETE',
        headers
      });
      if (res.ok) {
        setConfirmingKeyDelete(false);
        setKeyFeedback({ type: 'success', msg: 'API Key মুছে ফেলা হয়েছে এবং শেয়ার্ড মোড সক্রিয় হয়েছে।' });
        fetchAgentStatus();
      }
    } catch (e) {
      console.error('Delete key error:', e);
    } finally {
      setKeySaveLoading(false);
    }
  };

  const handleNewChat = () => {
    setMessages([]);
    setLastPendingCall(null);
  };

  if (!isAuthorized || !isOpen) return null;

  const latestAiText =
    [...messages]
      .reverse()
      .find((m) => m.role === 'ai')
      ?.text ||
    [...messages]
      .reverse()
      .find((m) => m.role === 'ai')
      ?.summary ||
    '';

  // ========================================================
  // COMPACT DOCKED FLOATING VOICE CALL / AUTOPILOT BAR
  // ========================================================
  if (isDocked) {
    return (
      <div className="fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-[110] w-[calc(100%-1.5rem)] max-w-lg animate-in fade-in slide-in-from-bottom-4 duration-200">
        <div
          className={`rounded-2xl border p-2.5 sm:p-3 shadow-2xl backdrop-blur-xl font-solaiman ${
            isDark
              ? 'bg-slate-950/92 border-indigo-500/40 text-slate-100 shadow-[0_18px_50px_rgba(0,0,0,0.75)]'
              : 'bg-white/95 border-indigo-200 text-slate-900 shadow-[0_18px_50px_rgba(30,58,138,0.22)]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <DeenoraMascotAvatar size={36} thinking={loading || autopilotRunning} />

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-black tracking-tight font-sans">Deenora AI</span>
                {voiceCallActive && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                    <span>
                      {isAiSpeaking
                        ? 'কথা বলছে'
                        : loading
                          ? 'কাজ করছে'
                          : isMicMuted
                            ? 'মিউট'
                            : 'শুনছে...'}
                    </span>
                  </span>
                )}
                {autopilotRunning && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/25">
                    <Sparkles size={10} />
                    <span>অটোপাইলট</span>
                  </span>
                )}
              </div>

              <p className="text-xs truncate opacity-85 mt-0.5">
                {liveTranscript
                  ? `🎙️ "${liveTranscript}"`
                  : autopilotRunning && autopilotLabel
                    ? autopilotLabel
                    : latestAiText || 'আপনার নির্দেশের অপেক্ষায় আছি...'}
              </p>
            </div>

            {/* Compact Call Controls */}
            <div className="flex items-center gap-1 shrink-0">
              {voiceCallActive ? (
                <>
                  <button
                    type="button"
                    onClick={toggleMicMute}
                    className={`p-2 rounded-xl transition-all cursor-pointer active:scale-95 ${
                      isMicMuted
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    }`}
                    title={isMicMuted ? 'মাইক চালু করুন' : 'মাইক মিউট করুন'}
                  >
                    {isMicMuted ? <MicOff size={15} /> : <Mic size={15} />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleSpeakerMute}
                    className={`p-2 rounded-xl transition-all cursor-pointer active:scale-95 ${
                      isSpeakerMuted
                        ? 'bg-amber-500/15 text-amber-500'
                        : isDark
                          ? 'bg-slate-800 text-slate-300 hover:text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                    title={isSpeakerMuted ? 'স্পিকার চালু করুন' : 'স্পিকার মিউট করুন'}
                  >
                    {isSpeakerMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={startVoiceCall}
                  className="p-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white transition-all cursor-pointer active:scale-95"
                  title="লাইভ ভয়েস কল শুরু করুন"
                >
                  <Phone size={15} />
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsDocked(false)}
                className={`p-2 rounded-xl transition-all cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 text-slate-300 hover:text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
                title="বড় করুন"
              >
                <Maximize2 size={15} />
              </button>

              <button
                type="button"
                onClick={voiceCallActive ? endVoiceCall : handleCloseDrawer}
                className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white transition-all cursor-pointer active:scale-95"
                title={voiceCallActive ? 'কল কাটুন' : 'বন্ধ করুন'}
              >
                {voiceCallActive ? <PhoneOff size={15} /> : <X size={15} />}
              </button>
            </div>
          </div>

          {liveTranscript && voiceCallActive && (
            <div className="mt-2 pt-2 border-t border-indigo-500/15 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-bold truncate">
                <span className="flex items-end gap-0.5 h-3">
                  <span className="w-0.5 h-2 bg-emerald-500 rounded-full animate-bounce" />
                  <span className="w-0.5 h-3 bg-cyan-500 rounded-full animate-bounce" style={{ animationDelay: '0.12s' }} />
                  <span className="w-0.5 h-1.5 bg-indigo-500 rounded-full animate-bounce" style={{ animationDelay: '0.24s' }} />
                </span>
                <span className="truncate">{liveTranscript}</span>
              </div>
              <button
                type="button"
                onClick={handleFlushVoiceTranscript}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                পাঠান
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 pt-3 pb-24 sm:p-5 md:p-6 animate-in fade-in duration-200">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm transition-opacity cursor-pointer"
        onClick={voiceCallActive ? () => setIsDocked(true) : handleCloseDrawer}
      />

      {/* Centered Floating Modal Popup (Raised above mobile bottom nav bar) */}
      <div
        className={`relative z-10 w-full max-w-xl sm:max-w-2xl h-[calc(100dvh-7.5rem)] sm:h-[86vh] max-h-[720px] rounded-3xl sm:rounded-[2rem] shadow-2xl flex flex-col overflow-hidden border transition-all duration-300 animate-in zoom-in-95 ${
          isDark
            ? 'bg-[#0A0F1E] border-slate-800 text-slate-100 shadow-[0_25px_70px_rgba(0,0,0,0.8)]'
            : 'bg-white border-slate-200/90 text-slate-800 shadow-[0_25px_70px_rgba(30,58,138,0.15)]'
        }`}
      >
        {/* Top Header Bar */}
        <div
          className={`px-4 py-3 sm:px-5 sm:py-3.5 border-b flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isDark
              ? 'bg-slate-900/90 border-slate-800 backdrop-blur-md'
              : 'bg-slate-50/95 border-slate-200 backdrop-blur-md'
          }`}
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <DeenoraMascotAvatar size={34} thinking={loading || isAiSpeaking} />

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h3 className={`font-black text-sm sm:text-base tracking-tight font-sans ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  Deenora AI
                </h3>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded-md font-black bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500 text-white shadow-2xs">
                  সহকারী
                </span>
                <span className="flex items-center gap-1 text-[9.5px] font-solaiman text-emerald-600 dark:text-emerald-400 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>{voiceCallActive ? 'কল চালু' : 'সক্রিয়'}</span>
                </span>
              </div>
              <p className="text-[10.5px] text-slate-500 dark:text-slate-400 font-solaiman truncate">
                {isPlatformAdmin
                  ? agentStatus.mode === 'byok'
                    ? 'আপনার নিজস্ব API Key সক্রিয় (আনলিমিটেড) ⚡'
                    : `ফ্রি কোটা বাকি: ${agentStatus.shared_usage?.remaining ?? 50}/${agentStatus.shared_usage?.daily_cap ?? 50}`
                  : 'লাইভ ভয়েস কল ও স্মার্ট অটোপাইলট প্রস্তুত ✨'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Live Voice Call Button */}
            <button
              type="button"
              onClick={toggleVoiceCall}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-black font-solaiman transition-all cursor-pointer active:scale-95 ${
                voiceCallActive
                  ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/30'
                  : 'bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white shadow-md shadow-emerald-600/25'
              }`}
              title={voiceCallActive ? 'লাইভ ভয়েস কল বন্ধ করুন' : 'লাইভ ভয়েস কল শুরু করুন'}
            >
              {voiceCallActive ? <PhoneOff size={14} /> : <Phone size={14} />}
              <span className="hidden xs:inline sm:inline">{voiceCallActive ? 'কল কাটুন' : 'লাইভ কল'}</span>
            </button>

            {/* Minimize to Compact Floating Bar */}
            <button
              type="button"
              onClick={() => setIsDocked(true)}
              className={`p-2 rounded-xl transition-all cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
              title="মিনিমাইজ করুন (স্ক্রিন দেখতে দেখতে কাজ করুন)"
            >
              <Minimize2 size={16} />
            </button>

            {/* BYOK Settings Button (Super Admin & Manager ONLY) */}
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab((prev) => (prev === 'settings' ? 'chat' : 'settings'))}
                className={`p-2 rounded-xl transition-all cursor-pointer ${
                  activeTab === 'settings'
                    ? 'bg-indigo-600 text-white'
                    : isDark
                      ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
                title="AI API Key সেটিংস"
              >
                <Settings2 size={16} />
              </button>
            )}

            {/* New Chat Button */}
            {messages.length > 0 && activeTab === 'chat' && (
              <button
                type="button"
                onClick={handleNewChat}
                className={`p-2 rounded-xl transition-all cursor-pointer ${
                  isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
                title="নতুন চ্যাট"
              >
                <Plus size={17} />
              </button>
            )}

            {/* Close Button */}
            <button
              type="button"
              onClick={handleCloseDrawer}
              className={`p-2 rounded-xl transition-all cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-800 hover:bg-slate-200'
              }`}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Live Voice Call Banner with Streaming Bangla Transcript */}
        {voiceCallActive && activeTab === 'chat' && (
          <div
            className={`px-4 py-3 border-b shrink-0 font-solaiman transition-all ${
              isDark
                ? 'bg-gradient-to-r from-emerald-950/60 via-slate-900 to-indigo-950/60 border-emerald-500/30'
                : 'bg-gradient-to-r from-emerald-50 via-white to-indigo-50 border-emerald-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {/* Animated Waveform Bars */}
                <div className="flex items-end gap-0.5 h-5 px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/25 shrink-0">
                  {[0, 1, 2, 3].map((bar) => (
                    <span
                      key={bar}
                      className={`w-1 rounded-full transition-all ${
                        isAiSpeaking
                          ? 'bg-cyan-500 animate-bounce'
                          : isListening && !isMicMuted
                            ? 'bg-emerald-500 animate-bounce'
                            : 'bg-slate-400 h-1.5'
                      }`}
                      style={{
                        height: isAiSpeaking || (isListening && !isMicMuted) ? `${8 + ((bar * 5) % 10)}px` : '5px',
                        animationDelay: `${bar * 0.11}s`
                      }}
                    />
                  ))}
                </div>

                <div className="min-w-0">
                  <p className={`text-xs font-black ${isDark ? 'text-emerald-300' : 'text-emerald-800'}`}>
                    {isAiSpeaking
                      ? '🔊 Deenora AI উত্তর দিচ্ছে...'
                      : loading
                        ? '⚡ নির্দেশ প্রক্রিয়া হচ্ছে...'
                        : isMicMuted
                          ? '🔇 মাইক্রোফোন মিউট করা আছে'
                          : '🎙️ শুনছি — বাংলায় বলুন...'}
                  </p>
                  <p className={`text-[11px] truncate ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {liveTranscript
                      ? `"${liveTranscript}"`
                      : 'বলা শেষ করে ১–২ সেকেন্ড থামলেই অটোমেটিক কাজ শুরু হবে'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {liveTranscript && (
                  <button
                    type="button"
                    onClick={handleFlushVoiceTranscript}
                    disabled={loading}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer active:scale-95"
                  >
                    এখনই পাঠান
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleMicMute}
                  className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                    isMicMuted
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-500'
                      : isDark
                        ? 'bg-slate-800 border-slate-700 text-emerald-400 hover:bg-slate-700'
                        : 'bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                  }`}
                  title={isMicMuted ? 'মাইক চালু করুন' : 'মাইক মিউট করুন'}
                >
                  {isMicMuted ? <MicOff size={14} /> : <Mic size={14} />}
                </button>

                <button
                  type="button"
                  onClick={toggleSpeakerMute}
                  className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                    isSpeakerMuted
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-500'
                      : isDark
                        ? 'bg-slate-800 border-slate-700 text-cyan-400 hover:bg-slate-700'
                        : 'bg-white border-indigo-200 text-indigo-700 hover:bg-indigo-50'
                  }`}
                  title={isSpeakerMuted ? 'ভয়েস উত্তর চালু করুন' : 'ভয়েস উত্তর মিউট করুন'}
                >
                  {isSpeakerMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Voice Unsupported / Permission Inline Notice */}
        {voiceNotice && (
          <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs flex items-center justify-between gap-2 font-solaiman shrink-0">
            <span>⚠️ {voiceNotice}</span>
            <button
              type="button"
              onClick={() => setVoiceNotice(null)}
              className="p-0.5 rounded hover:bg-amber-500/20 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Quota Exceeded Banner */}
        {quotaExceeded && (
          <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 text-amber-600 dark:text-amber-300 text-xs flex items-center justify-between font-solaiman shrink-0">
            <span>⚠️ আজকের ফ্রি ব্যবহারের লিমিট শেষ হয়েছে। আগামীকাল আবার চেষ্টা করুন।</span>
          </div>
        )}

        {/* ========================================================
            TAB 1: CHAT
            ======================================================== */}
        {activeTab === 'chat' && (
          <div className="flex-1 flex flex-col overflow-hidden min-h-0">
            {/* Messages Scroll Area */}
            <div
              className={`flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 ${
                isDark ? 'bg-slate-900/30' : 'bg-slate-50/50'
              }`}
            >
              {/* Empty / Welcome Hero State */}
              {messages.length === 0 && (
                <div className="my-auto py-4 sm:py-6 text-center flex flex-col items-center justify-center animate-in fade-in duration-300">
                  <div className="relative mb-2 flex items-center justify-center">
                    <AnimatedTypingMascot size={140} isDark={isDark} />
                  </div>

                  <h2
                    className={`text-xl sm:text-2xl font-black font-solaiman tracking-tight ${
                      isDark ? 'text-slate-100' : 'text-slate-900'
                    }`}
                  >
                    Deenora AI-তে স্বাগতম
                  </h2>
                  <p
                    className={`text-xs sm:text-sm font-solaiman max-w-sm mt-1 leading-relaxed ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}
                  >
                    ছাত্র, ফি, হাজিরা, পরীক্ষা, নম্বর এন্ট্রি, নোটিশ — বাংলায় বলুন বা লিখুন, বাকিটা আমি পরিচালনা করছি।
                  </p>

                  {/* 1-Tap Live Voice Call CTA */}
                  {!voiceCallActive && (
                    <button
                      type="button"
                      onClick={startVoiceCall}
                      className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-600 hover:from-emerald-600 hover:to-cyan-700 text-white text-xs sm:text-sm font-black font-solaiman shadow-lg shadow-emerald-600/25 active:scale-95 transition-all cursor-pointer"
                    >
                      <Phone size={15} />
                      <span>🎙️ লাইভ ভয়েস কল শুরু করুন</span>
                    </button>
                  )}

                  {/* Suggestion Chips */}
                  <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-md text-left font-solaiman">
                    {QUICK_SUGGESTIONS.map((s, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void handleSendMessage(s.replace(/^[^\s]+\s/, ''))}
                        className={`p-3 rounded-2xl border text-xs font-bold transition-all flex items-center gap-2.5 cursor-pointer active:scale-95 group ${
                          isDark
                            ? 'border-slate-800 bg-slate-900/80 hover:bg-slate-800 hover:border-indigo-500/40 text-slate-300 hover:text-white'
                            : 'border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-300 text-slate-700 hover:text-blue-700 shadow-2xs'
                        }`}
                      >
                        <span className="text-base group-hover:scale-110 transition-transform">
                          {s.split(' ')[0]}
                        </span>
                        <span className="truncate">{s.replace(/^[^\s]+\s/, '')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Render Messages */}
              {messages.map((m) => {
                const isUser = m.role === 'user';

                if (isUser) {
                  return (
                    <div key={m.id} className="flex justify-end animate-in fade-in slide-in-from-bottom-2 duration-200">
                      <div className="max-w-[85%] sm:max-w-[75%] space-y-1">
                        <div className="p-3.5 sm:p-4 rounded-2xl rounded-tr-xs bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white text-xs sm:text-sm font-solaiman leading-relaxed shadow-md">
                          {m.text}
                        </div>
                        <div className="text-[9.5px] text-slate-400 text-right px-1 font-mono">{m.time}</div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={m.id} className="flex items-start gap-2.5 sm:gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
                    <DeenoraMascotAvatar size={30} success={m.type === 'result'} className="shrink-0 mt-0.5" />
                    <div className="flex-1 max-w-[92%] sm:max-w-[85%] space-y-1">
                      {/* 1. Normal Text Bubble */}
                      {m.type === 'text' && (
                        <div
                          className={`relative group p-3.5 sm:p-4 rounded-2xl rounded-tl-xs border text-xs sm:text-sm font-solaiman leading-relaxed shadow-xs ${
                            isDark
                              ? 'bg-slate-800/80 border-slate-700/80 text-slate-100'
                              : 'bg-white border-slate-200/90 text-slate-800 shadow-sm'
                          }`}
                        >
                          <div className="whitespace-pre-wrap">{m.text}</div>
                          {m.text && (
                            <button
                              type="button"
                              onClick={() => handleCopy(m.id, m.text!)}
                              className={`absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity p-1.5 rounded-lg text-[10px] flex items-center gap-1 cursor-pointer ${
                                isDark ? 'bg-slate-700 text-slate-300 hover:bg-slate-600' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                              title="কপি করুন"
                            >
                              {copiedId === m.id ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                              <span>{copiedId === m.id ? 'কপি হয়েছে' : 'কপি'}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* 2. Tool Timeline Card */}
                      {m.type === 'tool_timeline' && (
                        <div
                          className={`p-4 rounded-2xl rounded-tl-xs border shadow-sm space-y-2.5 font-solaiman ${
                            isDark ? 'bg-cyan-950/20 border-cyan-800/40 text-slate-200' : 'bg-cyan-50/80 border-cyan-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-cyan-600 dark:text-cyan-400 text-xs font-bold">
                            <span className="w-2 h-2 rounded-full bg-cyan-500 animate-ping"></span>
                            <span>লাইভ কার্যক্রম সম্পন্ন হচ্ছে</span>
                          </div>
                          <div className="space-y-2">
                            {(m.steps || []).map((st, i) => (
                              <div
                                key={i}
                                className={`flex items-start gap-2 text-xs p-2.5 rounded-xl border ${
                                  isDark
                                    ? st.status === 'working'
                                      ? 'bg-cyan-500/10 border-cyan-500/30 animate-pulse'
                                      : 'bg-black/30 border-white/5'
                                    : st.status === 'working'
                                      ? 'bg-cyan-100/70 border-cyan-300 animate-pulse'
                                      : 'bg-white border-cyan-100'
                                }`}
                              >
                                <span>{st.status === 'done' ? '✅' : '⏳'}</span>
                                <div>
                                  <p className="font-bold">{st.label}</p>
                                  {st.detail && <p className="text-[11px] opacity-75 mt-0.5">{st.detail}</p>}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 3. Confirmation Card */}
                      {m.type === 'confirmation' && (
                        <div
                          className={`p-4 sm:p-5 rounded-2xl rounded-tl-xs border-2 shadow-md space-y-3 font-solaiman ${
                            isDark ? 'bg-amber-950/20 border-amber-500/60 text-slate-100' : 'bg-amber-50 border-amber-300 text-slate-900'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-xs">
                            <AlertCircle size={16} />
                            <span>অ্যাকশন নিশ্চিতকরণ প্রয়োজন</span>
                          </div>
                          <p className="text-xs sm:text-sm font-bold whitespace-pre-wrap leading-relaxed">
                            {m.summary}
                          </p>
                          <div className="pt-1 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleConfirmAction}
                              disabled={loading}
                              className="flex-1 py-2.5 px-4 bg-[#A3E635] hover:bg-lime-400 text-slate-950 font-black text-xs rounded-xl shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Check size={14} />
                              <span>✅ হ্যাঁ, করো</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelAction}
                              disabled={loading}
                              className={`py-2.5 px-4 rounded-xl font-bold text-xs transition-all cursor-pointer ${
                                isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                              }`}
                            >
                              বাতিল
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 4. Receipt-style Result Card */}
                      {m.type === 'result' && (
                        <div
                          className={`p-4 sm:p-5 rounded-2xl rounded-tl-xs border shadow-lg space-y-3 font-solaiman ${
                            isDark ? 'bg-emerald-950/20 border-emerald-500/40 text-slate-100' : 'bg-emerald-50/80 border-emerald-200 text-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2">
                            <h4 className="font-black text-sm sm:text-base text-emerald-600 dark:text-emerald-400">{m.title}</h4>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold">
                              সফল
                            </span>
                          </div>
                          {m.rows && m.rows.length > 0 && (
                            <div
                              className={`space-y-1.5 p-3 rounded-xl border ${
                                isDark ? 'bg-black/30 border-white/5' : 'bg-white border-emerald-100'
                              }`}
                            >
                              {m.rows.map(([k, v], i) => (
                                <div key={i} className="flex justify-between text-xs py-1 border-b border-emerald-500/10 last:border-0">
                                  <span className="text-slate-500 dark:text-slate-400">{k}</span>
                                  <span className="font-bold font-mono">{v}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {m.text && <p className="text-xs opacity-90 leading-relaxed">{m.text}</p>}
                        </div>
                      )}

                      {/* 5. Clarification Card */}
                      {m.type === 'clarification' && (
                        <div
                          className={`p-4 rounded-2xl rounded-tl-xs border shadow-sm space-y-3 font-solaiman ${
                            isDark ? 'bg-indigo-950/20 border-indigo-500/40 text-slate-100' : 'bg-indigo-50/80 border-indigo-200 text-slate-900'
                          }`}
                        >
                          <p className="text-xs sm:text-sm font-bold">{m.question}</p>
                          <div className="flex flex-wrap gap-2">
                            {(m.options || []).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleSendMessage(opt.label)}
                                className={`px-3.5 py-2 rounded-full border text-xs font-bold transition-all cursor-pointer active:scale-95 ${
                                  isDark
                                    ? 'bg-indigo-600/30 hover:bg-indigo-600 border-indigo-500/40 text-indigo-300 hover:text-white'
                                    : 'bg-white hover:bg-indigo-600 border-indigo-300 text-indigo-700 hover:text-white shadow-2xs'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 6. Error / Quota Card */}
                      {(m.type === 'error' || m.type === 'quota_exceeded') && (
                        <div className="p-3.5 rounded-2xl rounded-tl-xs bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-300 text-xs font-solaiman space-y-2">
                          <div className="flex items-center gap-2 font-bold">
                            <AlertCircle size={15} />
                            <span>{m.message}</span>
                          </div>
                          {m.type === 'error' && (
                            <button
                              type="button"
                              onClick={() => {
                                const lastUserText = messages.filter((msg) => msg.role === 'user').slice(-1)[0]?.text;
                                if (lastUserText) void handleSendMessage(lastUserText);
                              }}
                              className="px-3 py-1.5 bg-red-500/20 hover:bg-red-500/30 text-red-700 dark:text-red-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                              <RotateCcw size={12} />
                              <span>পুনরায় চেষ্টা করুন</span>
                            </button>
                          )}
                        </div>
                      )}

                      <div className="text-[9.5px] text-slate-400 px-1 font-mono">{m.time}</div>
                    </div>
                  </div>
                );
              })}

              {/* Typing Indicator */}
              {loading && (
                <div className="flex items-center gap-2.5 animate-in fade-in duration-200">
                  <DeenoraMascotAvatar size={30} thinking={true} className="shrink-0" />
                  <div
                    className={`px-4 py-2.5 rounded-2xl rounded-tl-xs border text-xs font-solaiman flex items-center gap-2 ${
                      isDark ? 'bg-slate-800/80 border-slate-700 text-slate-300' : 'bg-white border-slate-200 text-slate-700 shadow-xs'
                    }`}
                  >
                    <span>AI চিন্তা করছে</span>
                    <span className="flex gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-500 animate-bounce"></span>
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0.15s' }}></span>
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-500 animate-bounce" style={{ animationDelay: '0.3s' }}></span>
                    </span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Quick Suggestions Horizontal Scroll (when messages exist) */}
            {messages.length > 0 && messages.length <= 4 && (
              <div
                className={`px-3 py-2 border-t border-b overflow-x-auto no-scrollbar flex items-center gap-2 shrink-0 font-solaiman ${
                  isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-slate-100/80'
                }`}
              >
                <span className="text-[10px] uppercase font-mono text-amber-500 font-bold px-1 shrink-0 flex items-center gap-1">
                  <Sparkles size={11} />
                  <span>পরামর্শ:</span>
                </span>
                {QUICK_SUGGESTIONS.map((s, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => void handleSendMessage(s.replace(/^[^\s]+\s/, ''))}
                    disabled={loading}
                    className={`text-[11px] font-bold px-3 py-1 rounded-full border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      isDark
                        ? 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white hover:border-indigo-500'
                        : 'border-slate-200 bg-white text-slate-700 hover:text-blue-600 hover:border-blue-300 shadow-2xs'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {/* Sticky Input Bar */}
            <div
              className={`p-3 sm:p-4 border-t shrink-0 ${
                isDark ? 'border-slate-800 bg-slate-900/95' : 'border-slate-200 bg-white'
              }`}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendMessage();
                }}
                className={`relative flex items-center gap-2 border rounded-full p-1.5 pl-2.5 focus-within:ring-2 focus-within:ring-blue-500/30 transition-all ${
                  isDark ? 'bg-slate-950/70 border-slate-800 focus-within:border-indigo-500' : 'bg-slate-50 border-slate-300 focus-within:border-blue-500'
                }`}
              >
                {/* Live Voice Call Mic Button */}
                <button
                  type="button"
                  onClick={toggleVoiceCall}
                  className={`p-2 rounded-full transition-all cursor-pointer shrink-0 ${
                    voiceCallActive
                      ? 'bg-emerald-500 text-white shadow-md shadow-emerald-500/40 animate-pulse'
                      : isDark
                        ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                        : 'text-slate-500 hover:text-emerald-700 hover:bg-emerald-100'
                  }`}
                  title={voiceCallActive ? 'লাইভ ভয়েস কল চালু আছে (বন্ধ করতে চাপুন)' : 'লাইভ ভয়েস কল শুরু করুন'}
                >
                  {voiceCallActive ? <Mic size={16} /> : <Mic size={16} />}
                </button>

                {/* Auto Input */}
                <input
                  ref={inputRef}
                  type="text"
                  value={inputMessage}
                  onChange={(e) => setInputMessage(e.target.value)}
                  placeholder={
                    voiceCallActive
                      ? 'ভয়েস কল চালু আছে — বলুন অথবা এখানে লিখুন…'
                      : 'কিছু জিজ্ঞেস করো বা কমান্ড দাও…'
                  }
                  disabled={loading}
                  className={`flex-1 bg-transparent border-none text-xs sm:text-sm font-solaiman focus:outline-none ${
                    isDark ? 'text-slate-100 placeholder-slate-500' : 'text-slate-900 placeholder-slate-400'
                  }`}
                />

                {/* Clear text icon */}
                {inputMessage && (
                  <button
                    type="button"
                    onClick={() => setInputMessage('')}
                    className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}

                {/* Send Button */}
                <button
                  type="submit"
                  disabled={loading || !inputMessage.trim()}
                  className="w-9 h-9 rounded-full bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-800 disabled:opacity-30 text-white flex items-center justify-center shadow-md shadow-blue-500/25 active:scale-95 transition-all cursor-pointer shrink-0"
                  title="মেসেজ পাঠান"
                >
                  <Send size={15} />
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ========================================================
            TAB 2: SETTINGS (BYOK & Quota — Super Admin & Manager ONLY)
            ======================================================== */}
        {activeTab === 'settings' && isPlatformAdmin && (
          <div
            className={`flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 sm:space-y-5 font-solaiman ${
              isDark ? 'bg-slate-900/40' : 'bg-slate-50/50'
            }`}
          >
            <div>
              <h4 className={`font-black text-sm font-solaiman ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                AI Agent API Key সেটিংস (Dual-Mode)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                প্রতিষ্ঠান চাইলে নিজের ফ্রি Gemini API Key দিয়ে আনলিমিটেড প্রশ্ন করতে পারবে অথবা ডিফল্ট শেয়ার্ড ফ্রি লিমিট ব্যবহার করতে পারবে।
              </p>
            </div>

            {/* Mode Status Card */}
            <div
              className={`p-4 rounded-2xl border space-y-3 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-slate-400">বর্তমান মোড:</span>
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1.5 ${
                    agentStatus.mode === 'byok'
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/30'
                  }`}
                >
                  <CheckCircle2 size={13} />
                  <span>{agentStatus.mode === 'byok' ? 'নিজস্ব কী (BYOK) - আনলিমিটেড' : 'শেয়ার্ড মোড (দৈনিক ৫০ প্রশ্ন)'}</span>
                </span>
              </div>

              {agentStatus.has_custom_key ? (
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold text-slate-400">সংরক্ষিত Key:</p>
                    <code className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400">{agentStatus.masked_key}</code>
                  </div>
                  {confirmingKeyDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDeleteApiKey}
                        disabled={keySaveLoading}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer"
                      >
                        নিশ্চিত মুছুন
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingKeyDelete(false)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold cursor-pointer"
                      >
                        বাতিল
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingKeyDelete(true)}
                      disabled={keySaveLoading}
                      className="p-2 rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-all cursor-pointer active:scale-95"
                      title="Key মুছুন"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              ) : (
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex justify-between text-xs font-bold mb-1.5">
                    <span className="text-slate-500 dark:text-slate-400">আজকের ব্যবহৃত ফ্রি কোটা:</span>
                    <span className="text-blue-600 dark:text-blue-400 font-mono">
                      {agentStatus.shared_usage?.today_used || 0} / {agentStatus.shared_usage?.daily_cap || 50}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.min(100, ((agentStatus.shared_usage?.today_used || 0) / (agentStatus.shared_usage?.daily_cap || 50)) * 100)}%`
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Set Custom Key Form */}
            <div
              className={`p-4 sm:p-5 rounded-2xl border space-y-3.5 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center gap-2">
                <Key size={16} className="text-blue-600 dark:text-blue-400" />
                <h5 className={`text-xs font-black ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                  {agentStatus.has_custom_key ? 'নতুন API Key দিয়ে পরিবর্তন করুন' : 'নিজস্ব ফ্রি Gemini API Key যুক্ত করুন'}
                </h5>
              </div>

              <div className="space-y-2.5">
                <div className="relative">
                  <input
                    type={showKeyText ? 'text' : 'password'}
                    value={inputApiKey}
                    onChange={(e) => setInputApiKey(e.target.value)}
                    placeholder="AIzaSy..."
                    disabled={keySaveLoading}
                    className={`w-full px-3.5 py-2.5 pr-10 rounded-xl text-xs font-mono border focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                      isDark
                        ? 'bg-slate-950 border-slate-800 text-white placeholder-slate-600'
                        : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyText(!showKeyText)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                  >
                    {showKeyText ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {keyFeedback && (
                  <div
                    className={`p-2.5 rounded-xl text-xs font-bold flex items-center gap-2 ${
                      keyFeedback.type === 'success'
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                        : 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                    }`}
                  >
                    {keyFeedback.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                    <span>{keyFeedback.msg}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSaveApiKey}
                  disabled={keySaveLoading || !inputApiKey.trim()}
                  className="w-full py-2.5 px-4 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-800 active:scale-95 disabled:opacity-40 text-white font-black text-xs rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md shadow-blue-500/20"
                >
                  {keySaveLoading ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                  <span>যাচাই ও সংরক্ষণ করুন</span>
                </button>
              </div>
            </div>

            {/* Bangla Step-by-Step Setup Guide */}
            <div
              className={`p-4 rounded-2xl border space-y-2.5 text-xs ${
                isDark ? 'bg-slate-900/60 border-slate-800 text-slate-300' : 'bg-blue-50/60 border-blue-200 text-slate-700'
              }`}
            >
              <div className="flex items-center gap-2 font-black text-blue-600 dark:text-blue-400">
                <HelpCircle size={15} />
                <span>নিজের ফ্রি API key তৈরি করবেন যেভাবে:</span>
              </div>
              <ol className="list-decimal pl-4 space-y-1.5 text-[11px] leading-relaxed opacity-85">
                <li>
                  <a
                    href="https://aistudio.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-600 dark:text-blue-400 font-bold underline inline-flex items-center gap-1"
                  >
                    <span>aistudio.google.com</span>
                    <ExternalLink size={11} />
                  </a>
                  -এ আপনার Gmail দিয়ে লগইন করুন।
                </li>
                <li>বাম পাশের মেনু থেকে <strong>Get API Key</strong> এ ক্লিক করে <strong>Create API key</strong> চাপুন।</li>
                <li>যে গোপন Key-টি দেখাবে সেটি কপি করুন।</li>
                <li>উপরের বক্সে পেস্ট করে <strong>যাচাই ও সংরক্ষণ</strong> বাটনে চাপ দিন।</li>
              </ol>
              <div className="flex items-center gap-1.5 text-[10px] opacity-75 pt-1">
                <Info size={12} className="shrink-0 text-blue-500" />
                <span>নিজস্ব Key যুক্ত না করলেও প্রতিদিন ৫০টি ফ্রি কমান্ড পাবেন।</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <style>{`
        @keyframes spinClockwise {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes spinCounterClockwise {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(-360deg); }
        }
        @keyframes coreGlowPulse {
          0%, 100% { transform: scale(1); filter: drop-shadow(0 0 6px rgba(99, 102, 241, 0.6)); }
          50% { transform: scale(1.08); filter: drop-shadow(0 0 14px rgba(34, 211, 238, 0.85)); }
        }
        @keyframes coreThinkingPulse {
          0%, 100% { transform: scale(0.96); filter: drop-shadow(0 0 8px rgba(99, 102, 241, 0.8)); }
          50% { transform: scale(1.16); filter: drop-shadow(0 0 20px rgba(34, 211, 238, 1)); }
        }
      `}</style>
    </div>
  );
};

export default AdminAiAgentDrawer;
