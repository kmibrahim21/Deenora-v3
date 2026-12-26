import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CallProvider } from './context/CallContext';
import { voiceCallService } from './services/callService';

// Bridge for Android native Answer/Decline actions
if (typeof window !== 'undefined') {
  (window as any).handleNativeCallAction = (action: string, callId: string) => {
    console.log(`Deenora: handleNativeCallAction ${action} for ${callId}`);
    const act = String(action || '').toLowerCase().trim();
    if (act === 'answer' || act === 'accept' || act === 'accept_call') {
      // Trigger the web's answer flow — show call UI and connect WebRTC
      voiceCallService.answerIncomingCall(callId);
    } else if (act === 'decline' || act === 'end' || act === 'reject' || act === 'hangup' || act === 'reject_call' || act === 'end_call') {
      // Trigger decline — broadcast call:reject to admin
      voiceCallService.rejectCall(callId, true);
    } else if (act === 'incoming' || act === 'incoming_call' || act === 'show_incoming' || act === 'ring') {
      // Trigger incoming call UI with Answer / Decline buttons (no auto-answer)
      voiceCallService.showIncomingCallUI(callId);
    } else if (act === 'call_signal' || act === 'signal' || act.startsWith('call:')) {
      const ev = act.startsWith('call:') ? act : 'call_signal';
      voiceCallService.handleCallSignal(ev, { callId, ...voiceCallService.getActiveCall() });
    } else {
      voiceCallService.handleNativeAction(action, callId);
    }
  };
  (window as any).onNativeCallAction = (window as any).handleNativeCallAction;
  (window as any).handleCallSignal = (event: string, payload: any) => {
    return voiceCallService.handleCallSignal(event, payload);
  };
  (window as any).showIncomingCallUI = (callId?: string) => {
    return voiceCallService.showIncomingCallUI(callId);
  };
}

// Instantly capture Google OAuth redirect token from hash if returning from redirect safely
if (typeof window !== 'undefined' && window.location.hash && window.location.hash.includes('access_token=')) {
  try {
    if (!(window as any).AndroidInterface) {
      window.location.href = 'deenora://oauth' + window.location.hash;
    }
  } catch(e) {}
  import('./services/googleDriveBackup')
    .then(({ checkOAuthRedirectToken }) => {
      try {
        checkOAuthRedirectToken();
      } catch (err) {
        console.warn('[Init] checkOAuthRedirectToken notice:', err);
      }
    })
    .catch((err) => {
      console.warn('[Init] googleDriveBackup load notice:', err);
    });
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// Suppress benign Vite HMR/WebSocket errors that are expected in this environment
if (typeof window !== 'undefined') {
  const originalError = console.error;
  const originalWarn = console.warn;
  
  const isBenignError = (message: any) => {
    const msg = String(message || '');
    return (
      msg.includes('[vite]') ||
      msg.includes('WebSocket') ||
      msg.includes('HMR') ||
      msg.includes('connection refused')
    );
  };

  console.error = (...args: any[]) => {
    if (args.length > 0 && isBenignError(args[0])) return;
    originalError.apply(console, args);
  };

  console.warn = (...args: any[]) => {
    if (args.length > 0 && isBenignError(args[0])) return;
    originalWarn.apply(console, args);
  };

  // Auto-recover from stale deployment chunks (lazy imports / Vite preload errors)
  const isStaleChunkError = (reason: any) => {
    const msg = String(reason?.message || reason || '');
    return (
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed') ||
      msg.includes('error loading dynamically imported module') ||
      msg.includes('Loading chunk') ||
      msg.includes('Loading CSS chunk') ||
      msg.includes('Expected a JavaScript module script') ||
      msg.includes('MIME type') ||
      msg.includes('Failed to fetch')
    );
  };

  const triggerStaleChunkRecovery = (reason: string) => {
    const globalRecover = (window as any).__deenoraRecoverStaleChunk;
    if (typeof globalRecover === 'function') {
      globalRecover(reason);
      return;
    }
    const GUARD_KEY = '_deenora_chunk_recovered_at';
    try {
      const last = Number(sessionStorage.getItem(GUARD_KEY) || '0');
      if (last && Date.now() - last < 30000) return;
      sessionStorage.setItem(GUARD_KEY, String(Date.now()));
    } catch {}
    try {
      const next = new URL(window.location.href);
      next.searchParams.delete('_r');
      next.searchParams.set('_r', String(Date.now()));
      window.location.replace(next.toString());
    } catch {
      window.location.reload();
    }
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'STALE_ASSET_404') {
        triggerStaleChunkRecovery('sw-404');
      }
    });
  }

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerStaleChunkRecovery('vite:preloadError');
  });

  // Prevent "Unhandled Rejection" overlays for benign background network events and recover stale chunks
  window.addEventListener('unhandledrejection', (event) => {
    if (isStaleChunkError(event.reason)) {
      event.preventDefault();
      triggerStaleChunkRecovery(String(event.reason?.message || event.reason));
      return;
    }
    if (isBenignError(event.reason)) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
}

const root = createRoot(rootElement);
root.render(
  <ErrorBoundary>
    <CallProvider>
      <App />
    </CallProvider>
  </ErrorBoundary>
);

if (typeof window !== 'undefined') {
  (window as any).__DEENORA_MOUNTED__ = true;
  // Clean up any _r cache-buster query param silently while keeping URL/hash intact
  try {
    if (window.location.search.includes('_r=')) {
      const cleanUrl = new URL(window.location.href);
      if (cleanUrl.searchParams.has('_r')) {
        cleanUrl.searchParams.delete('_r');
        const nextRelative = cleanUrl.pathname + cleanUrl.search + cleanUrl.hash;
        window.history.replaceState(window.history.state, '', nextRelative);
      }
    }
  } catch {}
}

// Register PWA service worker explicitly for Mobile & Desktop Push Notifications + Auto-Updates
const registerServiceWorker = () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        console.log('[SW] ServiceWorker registered with scope:', reg.scope);
        // Proactively check for new deployments on load and when returning to the app
        reg.update().catch(() => {});
        let lastCheckedAt = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && Date.now() - lastCheckedAt > 5 * 60 * 1000) {
            lastCheckedAt = Date.now();
            reg.update().catch(() => {});
          }
        });
      })
      .catch((err) => {
        console.warn('[SW] ServiceWorker registration notice:', err);
      });
  }
};

const scheduleServiceWorker = () => {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as any).requestIdleCallback(registerServiceWorker, { timeout: 3000 });
  } else {
    setTimeout(registerServiceWorker, 1500);
  }
};

if (document.readyState === 'complete') {
  scheduleServiceWorker();
} else {
  window.addEventListener('load', scheduleServiceWorker, { once: true });
}
