import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  ArrowUp,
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
  Check,
  Copy,
  Mic,
  Plus,
  RotateCcw,
  Maximize2,
  Minimize2
} from 'lucide-react';
import { Institution, Profile, Language } from '../../types';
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

const EMPTY_SUGGESTIONS = [
  'আজকের ফি কালেকশন কত?',
  'নতুন শিক্ষার্থী ভর্তি করো',
  'দশম শ্রেণির হাজিরা দেখাও',
  'আগামীকালের নোটিশ তৈরি করো'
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
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDocked, setIsDocked] = useState(false);

  // Chat State
  const [messages, setMessages] = useState<MessagePayload[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastPendingCall, setLastPendingCall] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Voice-to-Text Dictation State (NO TTS, NO auto-send)
  const [isDictating, setIsDictating] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  // Visual Autopilot Status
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

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const dictationPrefixRef = useRef('');
  const isDictatingRef = useRef(false);

  // Keep madrasah_admin locked to chat tab
  useEffect(() => {
    if (!isPlatformAdmin && activeTab !== 'chat') {
      setActiveTab('chat');
    }
  }, [isPlatformAdmin, activeTab]);

  // Listen to VisualAutopilotOverlay status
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

  // Auto-resize composer textarea (1 to ~5 lines, max 140px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [inputMessage, isOpen, isDocked, activeTab]);

  const stopDictation = useCallback(() => {
    isDictatingRef.current = false;
    setIsDictating(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop error if recognition already ended
      }
      recognitionRef.current = null;
    }
  }, []);

  const startDictation = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setVoiceNotice('এই ব্রাউজারে ভয়েস ডিক্টেশন সমর্থিত নয়। Chrome বা Edge ব্যবহার করুন অথবা টাইপ করুন।');
      return;
    }

    stopDictation();
    setVoiceNotice(null);

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'bn-BD';
      recognition.continuous = true;
      recognition.interimResults = true;

      dictationPrefixRef.current = inputMessage.trimEnd();

      recognition.onstart = () => {
        isDictatingRef.current = true;
        setIsDictating(true);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (!isDictatingRef.current) return;

        let sessionFinal = '';
        let sessionInterim = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            sessionFinal += `${text} `;
          } else {
            sessionInterim += text;
          }
        }

        const spokenText = `${sessionFinal}${sessionInterim}`.replace(/\s+/g, ' ').trim();
        const prefix = dictationPrefixRef.current;
        const nextText = prefix ? (spokenText ? `${prefix} ${spokenText}` : prefix) : spokenText;
        setInputMessage(nextText);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'no-speech' || event.error === 'aborted') {
          stopDictation();
          return;
        }
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceNotice('মাইক্রোফোন পারমিশন অনুমতি দেওয়া হয়নি। ব্রাউজারের অ্যাড্রেস বার থেকে Microphone Allow করুন।');
        } else if (event.error === 'audio-capture') {
          setVoiceNotice('কোনো মাইক্রোফোন পাওয়া যায়নি। ডিভাইসের মাইক্রোফোন চেক করুন।');
        } else {
          setVoiceNotice('ভয়েস ডিক্টেশনে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
        }
        stopDictation();
      };

      recognition.onend = () => {
        isDictatingRef.current = false;
        setIsDictating(false);
        recognitionRef.current = null;
        // Leave transcribed text intact inside textarea for review/editing
        textareaRef.current?.focus();
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setVoiceNotice('মাইক্রোফোন চালু করা যায়নি। আবার চেষ্টা করুন।');
      stopDictation();
    }
  }, [inputMessage, stopDictation]);

  const toggleDictation = useCallback(() => {
    if (isDictatingRef.current) {
      stopDictation();
      textareaRef.current?.focus();
    } else {
      startDictation();
    }
  }, [startDictation, stopDictation]);

  const handleCloseDrawer = useCallback(() => {
    stopDictation();
    setIsDocked(false);
    onClose();
  }, [onClose, stopDictation]);

  useEffect(() => {
    if (!isOpen) {
      stopDictation();
      setIsDocked(false);
    }
  }, [isOpen, stopDictation]);

  useEffect(() => {
    return () => {
      stopDictation();
    };
  }, [stopDictation]);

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
    if (!isDocked && activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, isDocked, activeTab]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSendMessage = useCallback(
    async (msgText?: string, confirmedCallPayload?: any) => {
      if (isDictatingRef.current) {
        stopDictation();
      }

      const textToSend = (msgText !== undefined ? msgText : inputMessage).trim();
      if (!textToSend && !confirmedCallPayload) return;

      const timeNow = new Date().toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' });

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
            confirmedCall: confirmedCallPayload || null
          })
        });

        const rawText = await res.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          const gatewayMsg =
            res.status === 502 || res.status === 503 || res.status === 504
              ? 'AI সার্ভার থেকে উত্তর আসতে দেরি হচ্ছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
              : 'সার্ভার থেকে সঠিক উত্তর পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।';
          const parseErrMsg: MessagePayload = {
            id: `err-${Date.now()}`,
            role: 'ai',
            type: 'error',
            message: gatewayMsg,
            time: timeNow
          };
          setMessages((prev) => [...prev, parseErrMsg]);
          return;
        }

        if (res.status === 429 || data.error === 'QUOTA_EXCEEDED') {
          setQuotaExceeded(true);
          const quotaText = isPlatformAdmin
            ? 'আজকের ফ্রি লিমিট শেষ হয়েছে। সেটিংসে নিজস্ব API Key যুক্ত করে সীমাহীন ব্যবহার করতে পারবেন।'
            : 'আজকের দৈনিক AI ব্যবহারের সীমা শেষ হয়েছে। আগামীকাল আবার চেষ্টা করুন।';
          const quotaMsg: MessagePayload = {
            id: `q-${Date.now()}`,
            role: 'ai',
            type: 'quota_exceeded',
            message: quotaText,
            time: timeNow
          };
          setMessages((prev) => [...prev, quotaMsg]);
          return;
        }

        let aiMsg: MessagePayload;

        if (data.confirmation_required) {
          setLastPendingCall(data.confirmation_call);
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
          aiMsg = {
            id: `r-${Date.now()}`,
            role: 'ai',
            type: 'result',
            title: data.title || 'কাজটি সম্পন্ন হয়েছে',
            rows: data.rows || [],
            text: data.text || '',
            time: timeNow
          };
        } else if (data.type === 'clarification') {
          aiMsg = {
            id: `cl-${Date.now()}`,
            role: 'ai',
            type: 'clarification',
            question: data.question || '',
            options: data.options || [],
            time: timeNow
          };
        } else if (data.type === 'error' || data.error) {
          aiMsg = {
            id: `e-${Date.now()}`,
            role: 'ai',
            type: 'error',
            message: data.message || data.error || 'একটি সমস্যা দেখা দিয়েছে।',
            time: timeNow
          };
        } else {
          aiMsg = {
            id: `m-${Date.now()}`,
            role: 'ai',
            type: 'text',
            text: data.reply || data.text || 'কাজটি সম্পন্ন হয়েছে।',
            time: timeNow
          };
        }

        setMessages((prev) => [...prev, aiMsg]);

        // Trigger Visual Autopilot & dock into minimal floating pill
        if (data.autopilot && data.autopilot.target_view) {
          const autopilotPayload: AutopilotPayload = data.autopilot;
          setIsDocked(true);
          window.dispatchEvent(
            new CustomEvent('deenora:run-autopilot', { detail: autopilotPayload })
          );
        }

        if (agentStatus.mode === 'shared') {
          fetchAgentStatus();
        }
      } catch (err) {
        console.error('Agent chat error:', err);
        const errMsg: MessagePayload = {
          id: `err-${Date.now()}`,
          role: 'ai',
          type: 'error',
          message: 'সংযোগে সমস্যা হয়েছে। ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।',
          time: timeNow
        };
        setMessages((prev) => [...prev, errMsg]);
      } finally {
        setLoading(false);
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
      stopDictation
    ]
  );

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
      text: 'কাজটি বাতিল করা হয়েছে।',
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
        setKeyFeedback({ type: 'success', msg: 'API Key সফলভাবে যাচাই ও সংরক্ষণ হয়েছে।' });
        setInputApiKey('');
        setQuotaExceeded(false);
        fetchAgentStatus();
      } else {
        setKeyFeedback({ type: 'error', msg: data.error || 'API Key সঠিক নয় বা মেয়াদ উত্তীর্ণ।' });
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
    stopDictation();
    setMessages([]);
    setLastPendingCall(null);
    setVoiceNotice(null);
    setActiveTab('chat');
  };

  const handleSelectSuggestion = (suggestion: string) => {
    if (isDictatingRef.current) stopDictation();
    setInputMessage(suggestion);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (inputMessage.trim() && !loading) {
        void handleSendMessage();
      }
    }
  };

  if (!isAuthorized || !isOpen) return null;

  // ========================================================
  // COMPACT DOCKED PILL DURING VISUAL AUTOPILOT
  // ========================================================
  if (isDocked) {
    return (
      <div className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[110] max-w-[92vw] animate-in fade-in slide-in-from-bottom-3 duration-150">
        <div
          className={`flex items-center gap-2 rounded-full pl-4 pr-2 py-2 shadow-xl text-xs font-medium font-solaiman border ${
            isDark
              ? 'bg-zinc-100 text-zinc-900 border-zinc-200 shadow-black/40'
              : 'bg-zinc-900 text-white border-zinc-800 shadow-black/20'
          }`}
        >
          <button
            type="button"
            onClick={() => setIsDocked(false)}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
            title="প্যানেল বড় করুন"
          >
            <Sparkles size={14} className="shrink-0" />
            <span className="truncate max-w-[58vw] sm:max-w-xs">
              {autopilotRunning && autopilotLabel ? autopilotLabel : 'Deenora AI — প্যানেল খুলুন'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setIsDocked(false)}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isDark ? 'hover:bg-zinc-200 text-zinc-700' : 'hover:bg-zinc-800 text-zinc-300'
            }`}
            title="প্যানেল খুলুন"
            aria-label="Expand Deenora AI"
          >
            <Maximize2 size={12} />
          </button>
          <button
            type="button"
            onClick={handleCloseDrawer}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isDark ? 'hover:bg-zinc-200 text-zinc-700' : 'hover:bg-zinc-800 text-zinc-300'
            }`}
            title="বন্ধ করুন"
            aria-label="Close Deenora AI"
          >
            <X size={13} />
          </button>
        </div>
      </div>
    );
  }

  const canSend = inputMessage.trim().length > 0 && !loading;

  return (
    <div className="fixed inset-0 z-[100] flex justify-end animate-in fade-in duration-150">
      {/* Subtle Backdrop */}
      <div
        className="fixed inset-0 bg-black/25 backdrop-blur-[2px] transition-opacity cursor-pointer"
        onClick={handleCloseDrawer}
      />

      {/* Right Slide-Over Panel */}
      <aside
        className={`relative z-10 h-[100dvh] w-full flex flex-col border-l shadow-2xl transition-[width] duration-200 ease-out ${
          isExpanded ? 'sm:w-[680px]' : 'sm:w-[440px]'
        } ${
          isDark
            ? 'bg-[#111113] text-zinc-100 border-zinc-800'
            : 'bg-white text-zinc-900 border-zinc-200/80'
        }`}
        aria-label="Deenora AI Assistant"
      >
        {/* Minimal Top Header */}
        <header
          className={`h-14 px-4 border-b flex items-center justify-between shrink-0 ${
            isDark ? 'border-zinc-800/80' : 'border-zinc-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isDark ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-900 text-white'
              }`}
            >
              <Sparkles size={14} />
            </div>
            <h2 className="text-sm font-semibold tracking-tight truncate">Deenora AI</h2>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* New Chat */}
            <button
              type="button"
              onClick={handleNewChat}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title="নতুন চ্যাট"
              aria-label="New chat"
            >
              <Plus size={16} />
            </button>

            {/* Expand / Collapse Desktop Width */}
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              className={`hidden sm:flex w-8 h-8 rounded-lg items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title={isExpanded ? 'স্বাভাবিক প্রস্থ' : 'বড় করুন'}
              aria-label={isExpanded ? 'Collapse width' : 'Expand width'}
            >
              {isExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            {/* Settings (Super Admin & Manager ONLY) */}
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab((prev) => (prev === 'settings' ? 'chat' : 'settings'))}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  activeTab === 'settings'
                    ? isDark
                      ? 'bg-zinc-100 text-zinc-900'
                      : 'bg-zinc-900 text-white'
                    : isDark
                      ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                      : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
                }`}
                title="API Key সেটিংস"
                aria-label="AI settings"
              >
                <Settings2 size={15} />
              </button>
            )}

            {/* Close */}
            <button
              type="button"
              onClick={handleCloseDrawer}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
              }`}
              title="বন্ধ করুন"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Quota Notice (Inline minimal bar) */}
        {quotaExceeded && activeTab === 'chat' && (
          <div
            className={`px-4 py-2 border-b text-xs font-solaiman flex items-center justify-between gap-2 shrink-0 ${
              isDark
                ? 'bg-zinc-900 border-zinc-800 text-amber-300'
                : 'bg-amber-50/70 border-zinc-100 text-amber-800'
            }`}
          >
            <span>আজকের ফ্রি ব্যবহারের সীমা শেষ হয়েছে।</span>
          </div>
        )}

        {/* ========================================================
            TAB 1: CHAT
            ======================================================== */}
        {activeTab === 'chat' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Message Stream */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-5 space-y-6">
              {/* Clean Empty State */}
              {messages.length === 0 && (
                <div className="min-h-full flex flex-col items-center justify-center py-8 px-2 text-center">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center mb-4 ${
                      isDark ? 'bg-zinc-800/80 text-zinc-200' : 'bg-zinc-100 text-zinc-800'
                    }`}
                  >
                    <Sparkles size={18} />
                  </div>
                  <h3 className="text-lg font-semibold font-solaiman tracking-tight">
                    কীভাবে সাহায্য করতে পারি?
                  </h3>
                  <p
                    className={`text-xs font-solaiman mt-1.5 ${
                      isDark ? 'text-zinc-400' : 'text-zinc-500'
                    }`}
                  >
                    বাংলায় লিখুন অথবা মাইক অন করে বলুন
                  </p>

                  <div className="mt-7 grid grid-cols-1 gap-2 w-full max-w-sm">
                    {EMPTY_SUGGESTIONS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => handleSelectSuggestion(item)}
                        className={`rounded-xl border px-3.5 py-2.5 text-[13px] font-solaiman text-left transition-colors cursor-pointer ${
                          isDark
                            ? 'border-zinc-800 hover:bg-zinc-800/60 text-zinc-300'
                            : 'border-zinc-200/80 hover:bg-zinc-50 text-zinc-700'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Messages */}
              {messages.map((m) => {
                if (m.role === 'user') {
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-[14px] leading-relaxed font-solaiman whitespace-pre-wrap ${
                          isDark ? 'bg-zinc-800 text-zinc-100' : 'bg-zinc-100 text-zinc-900'
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={m.id} className="flex items-start gap-3">
                    {/* Minimal 24px Monochrome AI Icon */}
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 border ${
                        isDark
                          ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                          : 'bg-zinc-50 border-zinc-200 text-zinc-800'
                      }`}
                    >
                      <Sparkles size={12} />
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* 1. Editorial Text Response */}
                      {m.type === 'text' && (
                        <div className="group">
                          <div
                            className={`text-[14px] leading-7 font-solaiman whitespace-pre-wrap break-words ${
                              isDark ? 'text-zinc-200' : 'text-zinc-800'
                            }`}
                          >
                            {m.text}
                          </div>
                          {m.text && (
                            <div className="mt-1.5 flex items-center">
                              <button
                                type="button"
                                onClick={() => handleCopy(m.id, m.text!)}
                                className={`inline-flex items-center gap-1 text-[11px] font-solaiman px-1.5 py-0.5 rounded-md transition-colors cursor-pointer ${
                                  isDark
                                    ? 'text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80'
                                    : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'
                                }`}
                                title="কপি করুন"
                              >
                                {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                                <span>{copiedId === m.id ? 'কপি হয়েছে' : 'কপি'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 2. Tool Timeline Card */}
                      {m.type === 'tool_timeline' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-2 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-200'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-800'
                          }`}
                        >
                          <p className={`text-xs font-semibold ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                            কাজের অগ্রগতি
                          </p>
                          <div className="space-y-1.5">
                            {(m.steps || []).map((st, i) => (
                              <div key={i} className="flex items-start gap-2 text-xs">
                                <CheckCircle2
                                  size={14}
                                  className={`shrink-0 mt-0.5 ${
                                    st.status === 'done'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-zinc-400 animate-pulse'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="font-medium">{st.label}</p>
                                  {st.detail && (
                                    <p className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                      {st.detail}
                                    </p>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 3. Confirmation Card */}
                      {m.type === 'confirmation' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-3 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <div className={`flex items-center gap-1.5 text-xs font-semibold ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                            <AlertCircle size={14} />
                            <span>নিশ্চিতকরণ প্রয়োজন</span>
                          </div>
                          <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap">
                            {m.summary}
                          </p>
                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={handleConfirmAction}
                              disabled={loading}
                              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                                isDark
                                  ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
                              }`}
                            >
                              নিশ্চিত করুন
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelAction}
                              disabled={loading}
                              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                                isDark
                                  ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                                  : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                              }`}
                            >
                              বাতিল
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 4. Result Card */}
                      {m.type === 'result' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-2.5 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <h4 className="text-[13.5px] font-semibold">{m.title}</h4>
                          </div>
                          {m.rows && m.rows.length > 0 && (
                            <div
                              className={`divide-y text-xs ${
                                isDark ? 'divide-zinc-800' : 'divide-zinc-200/80'
                              }`}
                            >
                              {m.rows.map(([k, v], i) => (
                                <div key={i} className="flex justify-between gap-4 py-1.5">
                                  <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>{k}</span>
                                  <span className="font-medium font-mono tabular-nums text-right">{v}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {m.text && (
                            <p className={`text-xs leading-relaxed ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                              {m.text}
                            </p>
                          )}
                        </div>
                      )}

                      {/* 5. Clarification Card */}
                      {m.type === 'clarification' && (
                        <div
                          className={`rounded-xl border p-3.5 space-y-3 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-100'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-900'
                          }`}
                        >
                          <p className="text-[13.5px] font-medium leading-relaxed">{m.question}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {(m.options || []).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleSendMessage(opt.label)}
                                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                                  isDark
                                    ? 'border-zinc-700 bg-zinc-800/80 hover:bg-zinc-100 hover:text-zinc-900 text-zinc-200'
                                    : 'border-zinc-300 bg-white hover:bg-zinc-900 hover:text-white text-zinc-800'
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
                        <div
                          className={`rounded-xl border p-3.5 space-y-2.5 font-solaiman ${
                            isDark
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-200'
                              : 'border-zinc-200 bg-zinc-50/70 text-zinc-800'
                          }`}
                        >
                          <div className="flex items-start gap-2 text-xs leading-relaxed">
                            <AlertCircle size={14} className="text-red-500 shrink-0 mt-0.5" />
                            <span>{m.message}</span>
                          </div>
                          {m.type === 'error' && (
                            <button
                              type="button"
                              onClick={() => {
                                const lastUserText = messages.filter((msg) => msg.role === 'user').slice(-1)[0]?.text;
                                if (lastUserText) void handleSendMessage(lastUserText);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                                isDark
                                  ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
                              }`}
                            >
                              <RotateCcw size={12} />
                              <span>আবার চেষ্টা করুন</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Minimal Inline Thinking Dots */}
              {loading && (
                <div className="flex items-center gap-3">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                      isDark
                        ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                        : 'bg-zinc-50 border-zinc-200 text-zinc-800'
                    }`}
                  >
                    <Sparkles size={12} />
                  </div>
                  <div className="flex items-center gap-1.5 py-1.5" aria-label="AI thinking">
                    <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`} />
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`}
                      style={{ animationDelay: '150ms' }}
                    />
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${isDark ? 'bg-zinc-400' : 'bg-zinc-500'}`}
                      style={{ animationDelay: '300ms' }}
                    />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Unified ChatGPT / Antigravity Composer */}
            <div className="p-3 sm:p-4 shrink-0">
              {voiceNotice && (
                <div
                  className={`mb-2 px-3 py-2 rounded-xl border text-xs font-solaiman flex items-center justify-between gap-2 ${
                    isDark
                      ? 'bg-zinc-900 border-zinc-800 text-zinc-300'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-700'
                  }`}
                >
                  <span>{voiceNotice}</span>
                  <button
                    type="button"
                    onClick={() => setVoiceNotice(null)}
                    className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                    aria-label="Dismiss notice"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              <div
                className={`rounded-2xl border px-3.5 pt-3 pb-2.5 shadow-2xs transition-all ${
                  isDark
                    ? 'border-zinc-800 bg-zinc-900 focus-within:border-zinc-600'
                    : 'border-zinc-200 bg-zinc-50/80 focus-within:border-zinc-400 focus-within:bg-white'
                }`}
              >
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputMessage}
                  onChange={(e) => {
                    if (isDictatingRef.current) {
                      stopDictation();
                    }
                    setInputMessage(e.target.value);
                  }}
                  onKeyDown={handleComposerKeyDown}
                  placeholder="যেকোনো কাজের নির্দেশ লিখুন বা মাইকে বলুন..."
                  disabled={loading}
                  className={`w-full max-h-[140px] bg-transparent outline-none resize-none text-[14px] leading-6 font-solaiman ${
                    isDark
                      ? 'text-zinc-100 placeholder:text-zinc-500'
                      : 'text-zinc-900 placeholder:text-zinc-400'
                  }`}
                />

                <div className="flex items-center justify-between gap-2 pt-2">
                  {/* Left: Dictation Indicator or Quiet Helper */}
                  <div className="min-w-0 flex-1">
                    {isDictating ? (
                      <div className="inline-flex items-center gap-2 text-[11.5px] font-solaiman text-red-600 dark:text-red-400 truncate">
                        <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                        <span className="truncate">শুনছি... বলা শেষে টেক্সট দেখে সেন্ড করুন</span>
                      </div>
                    ) : (
                      <span
                        className={`text-[11px] font-solaiman truncate block ${
                          isDark ? 'text-zinc-500' : 'text-zinc-400'
                        }`}
                      >
                        Enter চাপলে সেন্ড হবে
                      </span>
                    )}
                  </div>

                  {/* Right: Mic Toggle + Send Button */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={toggleDictation}
                      disabled={loading}
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                        isDictating
                          ? isDark
                            ? 'bg-red-500/20 text-red-400 ring-1 ring-red-500/30 animate-pulse'
                            : 'bg-red-500/10 text-red-600 ring-1 ring-red-500/30 animate-pulse'
                          : isDark
                            ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                            : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70'
                      }`}
                      title={isDictating ? 'ডিক্টেশন থামান' : 'মাইক অন করে বলুন'}
                      aria-label={isDictating ? 'Stop voice dictation' : 'Start voice dictation'}
                    >
                      <Mic size={16} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSendMessage()}
                      disabled={!canSend}
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-all shrink-0 ${
                        canSend
                          ? isDark
                            ? 'bg-zinc-100 text-zinc-900 hover:bg-white cursor-pointer active:scale-95'
                            : 'bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer active:scale-95'
                          : isDark
                            ? 'bg-zinc-800 text-zinc-600 cursor-not-allowed'
                            : 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                      }`}
                      title="সেন্ড করুন"
                      aria-label="Send message"
                    >
                      <ArrowUp size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================
            TAB 2: SETTINGS (BYOK & Quota — Super Admin & Manager ONLY)
            ======================================================== */}
        {activeTab === 'settings' && isPlatformAdmin && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 font-solaiman">
            <div>
              <h3 className="text-sm font-semibold">AI API Key সেটিংস</h3>
              <p className={`text-xs mt-1 leading-relaxed ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                নিজস্ব Gemini API Key যুক্ত করলে দৈনিক সীমা ছাড়াই ব্যবহার করা যাবে, অথবা ডিফল্ট শেয়ার্ড কোটা চালু থাকবে।
              </p>
            </div>

            {/* Mode & Quota Status */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>বর্তমান মোড</span>
                <span className="font-semibold">
                  {agentStatus.mode === 'byok' ? 'নিজস্ব Key (আনলিমিটেড)' : 'শেয়ার্ড মোড (দৈনিক ৫০)'}
                </span>
              </div>

              {agentStatus.has_custom_key ? (
                <div
                  className={`pt-3 border-t flex items-center justify-between gap-2 ${
                    isDark ? 'border-zinc-800' : 'border-zinc-200'
                  }`}
                >
                  <div>
                    <p className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>সংরক্ষিত Key</p>
                    <code className="text-xs font-mono font-semibold">{agentStatus.masked_key}</code>
                  </div>
                  {confirmingKeyDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDeleteApiKey}
                        disabled={keySaveLoading}
                        className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        নিশ্চিত মুছুন
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingKeyDelete(false)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                          isDark ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200 text-zinc-700'
                        }`}
                      >
                        বাতিল
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingKeyDelete(true)}
                      disabled={keySaveLoading}
                      className="p-2 rounded-lg text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                      title="Key মুছুন"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ) : (
                <div className={`pt-3 border-t space-y-1.5 ${isDark ? 'border-zinc-800' : 'border-zinc-200'}`}>
                  <div className="flex justify-between text-xs">
                    <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>আজকের ব্যবহার</span>
                    <span className="font-mono tabular-nums font-medium">
                      {agentStatus.shared_usage?.today_used || 0} / {agentStatus.shared_usage?.daily_cap || 50}
                    </span>
                  </div>
                  <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-zinc-800' : 'bg-zinc-200'}`}>
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isDark ? 'bg-zinc-200' : 'bg-zinc-900'
                      }`}
                      style={{
                        width: `${Math.min(100, ((agentStatus.shared_usage?.today_used || 0) / (agentStatus.shared_usage?.daily_cap || 50)) * 100)}%`
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Custom Key Form */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50/70'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Key size={14} />
                <span>{agentStatus.has_custom_key ? 'API Key পরিবর্তন করুন' : 'নিজস্ব Gemini API Key যুক্ত করুন'}</span>
              </div>

              <div className="relative">
                <input
                  type={showKeyText ? 'text' : 'password'}
                  value={inputApiKey}
                  onChange={(e) => setInputApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  disabled={keySaveLoading}
                  className={`w-full px-3 py-2 pr-9 rounded-lg text-xs font-mono border outline-none transition-colors ${
                    isDark
                      ? 'bg-[#111113] border-zinc-700 focus:border-zinc-500 text-zinc-100 placeholder:text-zinc-600'
                      : 'bg-white border-zinc-300 focus:border-zinc-500 text-zinc-900 placeholder:text-zinc-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowKeyText((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer p-1"
                  aria-label="Toggle API key visibility"
                >
                  {showKeyText ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>

              {keyFeedback && (
                <div className="flex items-center gap-2 text-xs">
                  {keyFeedback.type === 'success' ? (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle size={14} className="text-red-500 shrink-0" />
                  )}
                  <span>{keyFeedback.msg}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleSaveApiKey}
                disabled={keySaveLoading || !inputApiKey.trim()}
                className={`w-full py-2 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  isDark
                    ? 'bg-zinc-100 text-zinc-900 hover:bg-white'
                    : 'bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                {keySaveLoading ? <RefreshCw size={13} className="animate-spin" /> : <Check size={13} />}
                <span>যাচাই ও সংরক্ষণ করুন</span>
              </button>
            </div>

            {/* Brief Guide */}
            <div
              className={`rounded-xl border p-4 space-y-2 text-xs leading-relaxed ${
                isDark ? 'border-zinc-800 text-zinc-400' : 'border-zinc-200 text-zinc-600'
              }`}
            >
              <p className={`font-semibold ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                API Key সংগ্রহের নির্দেশিকা
              </p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>
                  <a
                    href="https://aistudio.google.com"
                    target="_blank"
                    rel="noreferrer"
                    className={`underline inline-flex items-center gap-1 font-medium ${
                      isDark ? 'text-zinc-200' : 'text-zinc-900'
                    }`}
                  >
                    <span>aistudio.google.com</span>
                    <ExternalLink size={11} />
                  </a>{' '}
                  থেকে লগইন করুন।
                </li>
                <li>Get API Key মেনু থেকে নতুন Key তৈরি করে কপি করুন।</li>
                <li>উপরের বক্সে পেস্ট করে যাচাই ও সংরক্ষণ করুন।</li>
              </ol>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};

export default AdminAiAgentDrawer;
