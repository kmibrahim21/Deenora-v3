import React, { createContext, useContext, useEffect, useState, useCallback, useRef, ReactNode, Suspense } from 'react';
import { voiceCallService, CallPayload, CallStatus, CallStudentInfo, CallParticipantInfo } from '../services/callService';

const VoiceCallModal = React.lazy(() =>
  import('../components/call/VoiceCallModal').then((m) => ({ default: m.VoiceCallModal }))
);
const VoiceCallPermissionModal = React.lazy(() =>
  import('../components/call/VoiceCallPermissionModal').then((m) => ({ default: m.VoiceCallPermissionModal }))
);

// Helper: safe caller to Android WebView bridge methods
const native = (fn: string) => {
  try {
    (window as any).AndroidInterface?.[fn]?.();
  } catch {}
};

interface CallContextType {
  callStatus: CallStatus;
  activeCall: CallPayload | null;
  isCaller: boolean;
  duration: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  initSignaling: (institutionId: string, userId: string, phone?: string) => void;
  startCall: (student: CallStudentInfo, caller?: CallParticipantInfo, institutionId?: string) => Promise<boolean>;
  acceptCall: () => Promise<boolean>;
  rejectCall: (reason?: string, specificCallId?: string) => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleSpeaker: () => void;
}

const CallContext = createContext<CallContextType | undefined>(undefined);

export const CallProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [activeCall, setActiveCall] = useState<CallPayload | null>(null);
  const [isCaller, setIsCaller] = useState<boolean>(false);
  const [duration, setDuration] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(false);
  const [pendingCallRequest, setPendingCallRequest] = useState<{
    student: CallStudentInfo;
    caller?: CallParticipantInfo;
    institutionId?: string;
  } | null>(null);
  const autoAnswerRef = useRef<string | null>(null);
  const isFirstStatusRender = useRef<boolean>(true);
  const handledUrlRef = useRef<string>('');
  const activeCallRef = useRef<CallPayload | null>(null);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  // Task 3b: Native Android bridge sync on callStatus transitions
  useEffect(() => {
    if (isFirstStatusRender.current) {
      isFirstStatusRender.current = false;
      return;
    }
    if (callStatus === 'connected') {
      native('callStarted');
      voiceCallService.setSpeaker(false);
    } else if (callStatus === 'ended' || callStatus === 'rejected' || callStatus === 'busy' || callStatus === 'failed' || callStatus === 'idle') {
      native('stopRinging');
      native('callEnded');
      setIsSpeakerOn(false);
    }
  }, [callStatus]);

  // Initialize service listeners once
  useEffect(() => {
    voiceCallService.onStatusChange = (status, data) => {
      setCallStatus(status);
      setIsCaller(voiceCallService.getIsCaller());
      if (data) {
        setActiveCall(data);
      }
      if (status === 'connected') {
        setDuration(0);
        setIsSpeakerOn(false);
        voiceCallService.setSpeaker(false);
      } else if (status === 'busy') {
        setTimeout(() => {
          setCallStatus('idle');
          setActiveCall(null);
          setDuration(0);
          setIsMuted(false);
          setIsSpeakerOn(false);
        }, 3200);
      } else if (status === 'idle' || status === 'ended' || status === 'rejected' || status === 'failed') {
        setTimeout(() => {
          setCallStatus('idle');
          setActiveCall(null);
          setDuration(0);
          setIsMuted(false);
          setIsSpeakerOn(false);
        }, 1200);
      }
    };

    voiceCallService.onIncomingCall = (call) => {
      setActiveCall(call);
      setIsCaller(false);
      setCallStatus('incoming');
    };

    voiceCallService.onError = (msg) => {
      console.warn('[CallContext] Voice Call Notice:', msg);
    };

    return () => {
      voiceCallService.destroy();
    };
  }, []);

  // Listen for Service Worker incoming call actions & cross-tab events
  useEffect(() => {
    // Check if there is an active incoming call already in memory or localStorage
    const isBulkVoice = (id?: string, payload?: any) =>
      String(id || payload?.callId || payload?.call_id || '').trim().startsWith('ivc_') ||
      payload?.type === 'auto_voice_alert' ||
      payload?.call_mode === 'internet_voice_broadcast' ||
      (Boolean(payload?.audio_url) && payload?.type !== 'incoming_call');

    const existingCall = voiceCallService.getActiveCall();
    if (existingCall && !isBulkVoice(existingCall.callId, existingCall) && callStatus === 'idle') {
      setActiveCall(existingCall);
      setCallStatus('incoming');
    }

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('deenora_call_events');
      bc.onmessage = (event) => {
        if (event.data?.type === 'INCOMING_CALL' && event.data.payload && !isBulkVoice(event.data.payload.callId, event.data.payload)) {
          setActiveCall(event.data.payload);
          setIsCaller(false);
          setCallStatus('incoming');
        }
      };
      return () => {
        bc.close();
      };
    }
  }, []);

  // Listen for Service Worker incoming call actions (Tap "📞 রিসিভ করুন" or "❌ কেটে দিন" on mobile screen / lock screen)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSwMessage = async (event: MessageEvent) => {
      if (!event.data) return;
      if (event.data.type === 'AUTO_VOICE_ALERT' || String(event.data.callId || event.data.call_id || '').startsWith('ivc_')) {
        return;
      }
      if (event.data.type === 'ACCEPT_CALL_FROM_NOTIFICATION') {
        console.log('[CallContext] Received ACCEPT_CALL_FROM_NOTIFICATION from SW');
        native('stopRinging');
        const currentActive = activeCallRef.current || voiceCallService.getActiveCall();
        if (currentActive) {
          setActiveCall(currentActive);
          setCallStatus('connected');
        }
        await voiceCallService.acceptCall();
      } else if (event.data.type === 'REJECT_CALL_FROM_NOTIFICATION') {
        console.log('[CallContext] Received REJECT_CALL_FROM_NOTIFICATION from SW');
        native('stopRinging');
        voiceCallService.rejectCall('মোবাইলের নোটিফিকেশন থেকে কল বাতিল করা হয়েছে।', event.data?.callId || undefined, true);
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, []);

  // Listen for Android Native Bridge (MainActivity.kt / CallService.kt -> window.handleNativeCallAction)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleAction = async (action: string, callId?: string) => {
      console.log(`Deenora: handleNativeCallAction ${action} for ${callId}`);
      const cleanAction = String(action || '').toLowerCase().trim();
      if (
        cleanAction === 'auto_voice_alert' ||
        cleanAction === 'internet_voice_broadcast' ||
        String(callId || '').trim().startsWith('ivc_')
      ) {
        console.log('[CallContext] Ignoring bulk internet voice alert in 1-to-1 handleAction:', { cleanAction, callId });
        return;
      }

      if (cleanAction === 'accept_call' || cleanAction === 'answer' || cleanAction === 'accept') {
        native('stopRinging');
        setIsCaller(false);
        autoAnswerRef.current = null;
        const currentActive = activeCallRef.current || voiceCallService.getActiveCall();
        if (currentActive && (!callId || currentActive.callId === callId)) {
          currentActive.role = 'callee';
          currentActive.isCaller = false;
          setActiveCall(currentActive);
          setCallStatus('connected');
        }
        await voiceCallService.answerIncomingCall(callId);
      } else if (cleanAction === 'incoming' || cleanAction === 'incoming_call' || cleanAction === 'show_incoming' || cleanAction === 'ring') {
        setIsCaller(false);
        autoAnswerRef.current = null;
        await voiceCallService.showIncomingCallUI(callId);
      } else if (cleanAction === 'reject_call' || cleanAction === 'decline' || cleanAction === 'reject' || cleanAction === 'end' || cleanAction === 'hangup' || cleanAction === 'end_call') {
        native('stopRinging');
        autoAnswerRef.current = null;
        await voiceCallService.rejectCall(callId, true);
        setCallStatus('idle');
        setActiveCall(null);
      } else if (cleanAction === 'mute_toggle' || cleanAction === 'togglemute' || cleanAction === 'toggle_mute') {
        const nextMuted = voiceCallService.toggleMute();
        setIsMuted(nextMuted);
      } else if (cleanAction === 'call_signal' || cleanAction === 'signal' || cleanAction.startsWith('call:')) {
        const ev = cleanAction.startsWith('call:') ? cleanAction : 'call_signal';
        await voiceCallService.handleCallSignal(ev, { callId, ...voiceCallService.getActiveCall() });
      }
    };

    (window as any).handleNativeCallAction = handleAction;
    (window as any).onNativeCallAction = handleAction;
    (window as any).handleCallSignal = (event: string, payload: any) => {
      return voiceCallService.handleCallSignal(event, payload);
    };

    (window as any).setDeviceFcmToken = async (token: string, phone?: string) => {
      console.log('[CallContext] Received setDeviceFcmToken from Android:', token ? `${token.substring(0, 15)}...` : '');
      if (!token) return;
      try {
        localStorage.setItem('deenora_fcm_token', token);
        const resolvedPhone = phone || (activeCallRef.current?.calleePhone) || (typeof window !== 'undefined' ? localStorage.getItem('parent_phone') : null);
        const regKey = `${token}|${resolvedPhone || ''}`;
        try {
          const cachedRaw = localStorage.getItem('deenora_fcm_callctx_reg_v1');
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            if (cached?.key === regKey && typeof cached?.ts === 'number' && Date.now() - cached.ts < 24 * 60 * 60 * 1000) {
              return;
            }
          }
        } catch {}

        const res = await fetch('/api/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register_token',
            token,
            phone: resolvedPhone || undefined,
          }),
        });
        if (res.ok) {
          try {
            localStorage.setItem('deenora_fcm_callctx_reg_v1', JSON.stringify({ key: regKey, ts: Date.now() }));
          } catch {}
        }
      } catch (err) {
        console.warn('[CallContext] register_token error:', err);
      }
    };

    return () => {
      if (typeof window !== 'undefined') {
        (window as any).handleNativeCallAction = (act: string, cId?: string) => {
          console.log(`Deenora: handleNativeCallAction ${act} for ${cId}`);
          const a = String(act || '').toLowerCase().trim();
          if (a === 'auto_voice_alert' || a === 'internet_voice_broadcast' || String(cId || '').trim().startsWith('ivc_')) {
            return false;
          }
          if (a === 'answer' || a === 'accept' || a === 'accept_call') {
            setIsCaller(false);
            return voiceCallService.answerIncomingCall(cId);
          } else if (a === 'decline' || a === 'end' || a === 'reject' || a === 'hangup' || a === 'reject_call' || a === 'end_call') {
            return voiceCallService.rejectCall(cId, true);
          } else if (a === 'incoming' || a === 'incoming_call' || a === 'show_incoming' || a === 'ring') {
            setIsCaller(false);
            return voiceCallService.showIncomingCallUI(cId);
          } else if (a === 'call_signal' || a === 'signal' || a.startsWith('call:')) {
            const ev = a.startsWith('call:') ? a : 'call_signal';
            return voiceCallService.handleCallSignal(ev, { callId: cId, ...voiceCallService.getActiveCall() });
          }
          return voiceCallService.handleNativeAction(act, cId);
        };
        (window as any).onNativeCallAction = (window as any).handleNativeCallAction;
        (window as any).handleCallSignal = (event: string, payload: any) => {
          return voiceCallService.handleCallSignal(event, payload);
        };
      }
    };
  }, []);

  // Auto-answer or open call screen if user unlocked phone / opened app directly from lock screen notification, FCM tap, or URL query (?answer=1&call_id=xxx)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const search = window.location.search;
    if (!search || handledUrlRef.current === search) return;

    const params = new URLSearchParams(search);
    const isFcmTap = params.get('fcm_tap') === '1';
    const answerVal = params.get('answer');
    const targetCallId = params.get('call_id');
    const nativeUiParam = params.get('native_ui');
    if ((nativeUiParam === '1' || nativeUiParam === 'true') && typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('deenora_native_ui', '1');
    }

    let action = params.get('action') || params.get('call_action');
    const urlType = params.get('type');
    if (
      action === 'auto_voice_alert' ||
      action === 'internet_voice_broadcast' ||
      urlType === 'auto_voice_alert' ||
      String(targetCallId || '').trim().startsWith('ivc_')
    ) {
      handledUrlRef.current = search;
      return;
    }

    if (!action) {
      if (answerVal === '1') {
        action = 'accept_call';
      } else if (answerVal === '0') {
        action = 'reject_call';
      } else if (isFcmTap) {
        action = 'incoming_call';
      }
    }

    if (!action && !answerVal && !isFcmTap) return;
    handledUrlRef.current = search;

    if (action === 'reject_call' || action === 'decline' || action === 'reject' || answerVal === '0') {
      native('stopRinging');
      voiceCallService.rejectCall('অভিভাবক কল কেটে দিয়েছেন।', targetCallId || undefined, true);
      const url = new URL(window.location.href);
      ['fcm_tap', 'answer', 'caller_name', 'call_id', 'action', 'call_action', 'native_ui', 't'].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));
      return;
    }

    if (action === 'end' || action === 'end_call' || action === 'hangup') {
      native('stopRinging');
      voiceCallService.endCall();
      const url = new URL(window.location.href);
      ['fcm_tap', 'answer', 'caller_name', 'call_id', 'action', 'call_action', 'native_ui', 't'].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));
      return;
    }

    if (action === 'accept_call' || action === 'answer' || action === 'accept') {
      setIsCaller(false);
      const pendingCall = activeCall || voiceCallService.getActiveCall();
      if (pendingCall && (!targetCallId || pendingCall.callId === targetCallId)) {
        pendingCall.role = 'callee';
        pendingCall.isCaller = false;
        setActiveCall(pendingCall);
        console.log('[CallContext] Auto-answering call from URL parameter (?answer=1):', pendingCall.callId);
        native('stopRinging');
        setCallStatus('connected');
        voiceCallService.acceptCall();
      } else if (targetCallId) {
        console.log('[CallContext] Fresh start with ?answer=1&call_id=' + targetCallId + '. Staging auto-answer...');
        autoAnswerRef.current = targetCallId;
        voiceCallService.setPendingAutoAnswer(targetCallId);
        native('stopRinging');
        voiceCallService.subscribeCallRoom(targetCallId);
        voiceCallService.requestOffer(targetCallId);
      }

      // Clean query parameter from URL without reload
      const url = new URL(window.location.href);
      ['fcm_tap', 'answer', 'caller_name', 'call_id', 'action', 'call_action', 'native_ui', 't'].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));
      return;
    }

    if (action === 'incoming_call' || action === 'incoming') {
      console.log('[CallContext] Opening incoming call screen from URL / notification tap:', targetCallId);
      voiceCallService.showIncomingCallUI(targetCallId || undefined);

      // Clean query parameter from URL without reload
      const url = new URL(window.location.href);
      ['fcm_tap', 'answer', 'caller_name', 'call_id', 'action', 'call_action', 'native_ui', 't'].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));
      return;
    }
  }, [activeCall, callStatus]);

  // Auto-answer when incoming call arrives if user tapped answer on native lockscreen/FCM notification or URL
  useEffect(() => {
    if (callStatus === 'incoming' && activeCall?.callId && (autoAnswerRef.current === activeCall.callId || autoAnswerRef.current === '__ANY__')) {
      if (voiceCallService.getIsCallAnswered()) {
        autoAnswerRef.current = null;
        return;
      }
      console.log('[CallContext] Auto-answering incoming call matching autoAnswerRef:', activeCall.callId);
      autoAnswerRef.current = null;
      native('stopRinging');
      setCallStatus('connected');
      voiceCallService.acceptCall();
    }
  }, [callStatus, activeCall]);

  // Duration timer during connected call
  useEffect(() => {
    let timer: any = null;
    if (callStatus === 'connected') {
      timer = setInterval(() => {
        setDuration((prev) => prev + 1);
      }, 1000);
    } else {
      setDuration(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callStatus]);

  const initSignaling = useCallback((institutionId: string, userId: string, phone?: string) => {
    if (institutionId || userId || phone) {
      voiceCallService.initSignaling(institutionId, userId, phone);
    }
  }, []);

  const executeStartCall = useCallback(
    async (student: CallStudentInfo, caller?: CallParticipantInfo, institutionId?: string) => {
      const activeInstId = institutionId || activeCall?.institutionId || '';
      const activeCaller = caller || {
        id: 'user-caller',
        name: 'শিক্ষক / এডমিন',
        role: 'teacher',
      };

      setIsCaller(true);
      return await voiceCallService.startCall(student, activeCaller, activeInstId);
    },
    [activeCall]
  );

  const startCall = useCallback(
    async (student: CallStudentInfo, caller?: CallParticipantInfo, institutionId?: string): Promise<boolean> => {
      // Check if permission was already granted previously in this session/browser
      const alreadyGranted = typeof window !== 'undefined' && localStorage.getItem('deenora_call_permission_granted') === 'true';

      // Check browser permissions query if supported
      let needsPrompt = !alreadyGranted;
      if (typeof navigator !== 'undefined' && (navigator as any).permissions && (navigator as any).permissions.query) {
        try {
          const micStatus = await (navigator as any).permissions.query({ name: 'microphone' });
          if (micStatus.state === 'granted') {
            needsPrompt = false;
          }
        } catch {}
      }

      if (needsPrompt) {
        // Show polished pre-call permission modal
        setPendingCallRequest({ student, caller, institutionId });
        return true;
      }

      return await executeStartCall(student, caller, institutionId);
    },
    [executeStartCall]
  );

  const handlePermissionGranted = useCallback(async () => {
    if (!pendingCallRequest) return;
    const { student, caller, institutionId } = pendingCallRequest;
    setPendingCallRequest(null);
    await executeStartCall(student, caller, institutionId);
  }, [pendingCallRequest, executeStartCall]);

  const handlePermissionCancel = useCallback(() => {
    setPendingCallRequest(null);
  }, []);

  const acceptCall = useCallback(async () => {
    native('stopRinging');
    const callId = voiceCallService.activeCallData?.callId || voiceCallService.getActiveCall()?.callId || activeCall?.callId;
    if (typeof window !== 'undefined' && typeof (window as any).handleNativeCallAction === 'function' && callId) {
      return await (window as any).handleNativeCallAction('answer', callId);
    }
    return await voiceCallService.acceptCall();
  }, [activeCall]);

  const rejectCall = useCallback(async (reason?: string, specificCallId?: string) => {
    native('stopRinging');
    const callId = specificCallId || voiceCallService.activeCallData?.callId || voiceCallService.getActiveCall()?.callId || activeCall?.callId;
    if (typeof window !== 'undefined' && typeof (window as any).handleNativeCallAction === 'function') {
      return await (window as any).handleNativeCallAction('decline', callId);
    }
    await voiceCallService.rejectCall(reason, specificCallId || callId, true);
  }, [activeCall]);

  const endCall = useCallback(async () => {
    await voiceCallService.endCall();
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      voiceCallService.setMuted(next);
      return next;
    });
  }, []);

  const toggleSpeaker = useCallback(() => {
    setIsSpeakerOn((prev) => {
      const next = !prev;
      voiceCallService.setSpeaker(next);
      return next;
    });
  }, []);

  // Check if Native Call UI mode is active (parent Android app CallActivity handles UI)
  // Detect: (a) URL param native_ui=1, (b) window.__nativeCallUi === true, (c) window.AndroidInterface?.isNativeCallUi?.() === true
  const isNativeUiMode = (): boolean => {
    if (typeof window === 'undefined') return false;
    try {
      // (a) URL param native_ui=1
      const params = new URLSearchParams(window.location.search);
      if (params.get('native_ui') === '1' || params.get('native_ui') === 'true') return true;

      // (b) window.__nativeCallUi === true
      if ((window as any).__nativeCallUi === true || (window as any).__NATIVE_UI_MODE__ === true) return true;

      // (c) window.AndroidInterface?.isNativeCallUi?.() === true
      const ai = (window as any).AndroidInterface;
      if (ai) {
        if (typeof ai.isNativeCallUi === 'function' && ai.isNativeCallUi() === true) return true;
        if (typeof ai.isNativeUi === 'function' && ai.isNativeUi() === true) return true;
        if (typeof ai.getNativeUiMode === 'function' && ai.getNativeUiMode() === true) return true;
      }

      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('deenora_native_ui') === '1') return true;
    } catch {}
    return false;
  };

  const isParentUser = (): boolean => {
    if (typeof window === 'undefined') return false;
    try {
      if (localStorage.getItem('parent_session')) return true;
      if (localStorage.getItem('parent_phone')) return true;
      const cached = localStorage.getItem('user_profile') || localStorage.getItem('profile');
      if (cached) {
        const p = JSON.parse(cached);
        if (p.role === 'parent') return true;
      }
    } catch {}
    return !isCaller;
  };

  // Ensure web call UI is NEVER suppressed on answer so VoiceCallModal is always visible
  const suppressWebModal = false;

  return (
    <CallContext.Provider
      value={{
        callStatus,
        activeCall,
        isCaller,
        duration,
        isMuted,
        isSpeakerOn,
        initSignaling,
        startCall,
        acceptCall,
        rejectCall,
        endCall,
        toggleMute,
        toggleSpeaker,
      }}
    >
      {children}
      {!suppressWebModal && callStatus !== 'idle' && activeCall && (
        <Suspense fallback={null}>
          <VoiceCallModal
            status={callStatus}
            callData={activeCall}
            isCaller={isCaller}
            duration={duration}
            isMuted={isMuted}
            isSpeakerOn={isSpeakerOn}
            onAccept={acceptCall}
            onReject={rejectCall}
            onEnd={endCall}
            onToggleMute={toggleMute}
            onToggleSpeaker={toggleSpeaker}
          />
        </Suspense>
      )}
      {pendingCallRequest && (
        <Suspense fallback={null}>
          <VoiceCallPermissionModal
            isOpen={!!pendingCallRequest}
            calleeName={pendingCallRequest?.student?.guardian_name || pendingCallRequest?.student?.name}
            onGrant={handlePermissionGranted}
            onCancel={handlePermissionCancel}
          />
        </Suspense>
      )}
    </CallContext.Provider>
  );
};

export const useVoiceCall = (): CallContextType => {
  const context = useContext(CallContext);
  if (!context) {
    throw new Error('useVoiceCall must be used within a CallProvider');
  }
  return context;
};
