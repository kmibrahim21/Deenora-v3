import { useEffect, useRef } from 'react';
import { executeBackHandlerStack } from '../utils/backHandler';

declare global {
  interface Window {
    handleNativeBackPressed?: () => boolean;
  }
}

let lastRootBackPress = 0;

export const showExitToast = (message: string) => {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('deenora-exit-toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = 'deenora-exit-toast';
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    bottom: 90px;
    left: 50%;
    transform: translateX(-50%) translateY(10px);
    background-color: rgba(15, 23, 42, 0.92);
    color: #ffffff;
    padding: 10px 22px;
    border-radius: 9999px;
    z-index: 999999;
    font-size: 13px;
    font-weight: 700;
    transition: all 0.25s ease-out;
    pointer-events: none;
    font-family: 'Hind Siliguri', 'Noto Sans Bengali', sans-serif;
    box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.3);
    text-align: center;
    border: 1px solid rgba(255, 255, 255, 0.15);
  `;
  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.transform = 'translateX(-50%) translateY(0)';
  });

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(-50%) translateY(10px)';
    setTimeout(() => {
      if (document.body.contains(toast)) {
        document.body.removeChild(toast);
      }
    }, 300);
  }, 2000);
};

export const useAndroidBackHandler = (
  currentView: string,
  setView: (view: any) => void,
  userRole?: string,
  lang: 'bn' | 'en' = 'bn',
  onStepBack?: () => void
) => {
  const currentViewRef = useRef(currentView);
  const userRoleRef = useRef(userRole);
  const onStepBackRef = useRef(onStepBack);
  const hasPushedGuardRef = useRef(false);

  useEffect(() => {
    currentViewRef.current = currentView;
    userRoleRef.current = userRole;
    onStepBackRef.current = onStepBack;

    if (typeof window === 'undefined') return;
    const isNativeAndroidWebView =
      Boolean((window as any).AndroidInterface) || Boolean((window as any).AndroidCallBridge);

    if (!isNativeAndroidWebView && hasPushedGuardRef.current) {
      window.history.replaceState({ view: currentView, deenoraGuard: true }, '');
    }
  }, [currentView, userRole, onStepBack]);

  useEffect(() => {
    const isNativeAndroidWebView =
      typeof window !== 'undefined' &&
      (Boolean((window as any).AndroidInterface) || Boolean((window as any).AndroidCallBridge));

    // Universal native back bridge function called directly by Android MainActivity
    window.handleNativeBackPressed = (): boolean => {
      // 1. Execute handlers from priority-sorted stack (modals, zoomed images, sub-tabs)
      const handledByStack = executeBackHandlerStack();
      if (handledByStack) {
        return true;
      }

      // 2. Fallback check: Close any open HTML modal/dialog overlay with a close button
      const modalCloseBtn = document.querySelector<HTMLElement>(
        '.modal-overlay button.close-modal, [data-modal-close], button[aria-label="Close"], button[aria-label="close"], button.close-btn'
      );
      if (modalCloseBtn) {
        try {
          modalCloseBtn.click();
          return true;
        } catch {}
      }

      // 3. Step-by-step hierarchical navigation if not on root dashboard
      const cView = currentViewRef.current;
      const uRole = userRoleRef.current;
      const isRoot =
        cView === 'home' ||
        cView === 'admin-dashboard' ||
        cView === 'parent-portal' ||
        cView === 'marketer-portal';

      if (!isRoot) {
        if (onStepBackRef.current) {
          onStepBackRef.current();
        } else {
          setView(
            uRole === 'parent'
              ? 'parent-portal'
              : uRole === 'super_admin' || uRole === 'manager'
              ? 'admin-dashboard'
              : 'home'
          );
        }
        return true;
      }

      // 4. Double-back to exit on root page
      const now = Date.now();
      if (now - lastRootBackPress < 2000) {
        return false; // Return false to signal Android native code / browser to exit
      }
      lastRootBackPress = now;

      const exitMsg =
        lang === 'bn' ? 'অ্যাপ থেকে বের হতে আবার ব্যাক চাপুন' : 'Press back again to exit';
      showExitToast(exitMsg);
      return true;
    };

    // Inside Android WebView, MainActivity.kt intercepts hardware Back directly and calls
    // window.handleNativeBackPressed(). Never pushState here so webView.canGoBack() stays false
    // and double-back exits immediately on the root screen.
    if (isNativeAndroidWebView) {
      return;
    }

    // Regular mobile browser / PWA: push at most ONE sentinel entry on initial mount,
    // and use replaceState on subsequent view changes.
    if (typeof window !== 'undefined' && !hasPushedGuardRef.current) {
      hasPushedGuardRef.current = true;
      if (!window.history.state?.deenoraGuard) {
        window.history.pushState({ view: currentViewRef.current, deenoraGuard: true }, '');
      }
    }

    const handlePopState = (_event: PopStateEvent) => {
      if (window.handleNativeBackPressed) {
        const handled = window.handleNativeBackPressed();
        if (handled) {
          window.history.pushState({ view: currentViewRef.current, deenoraGuard: true }, '');
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [setView, lang]);
};
