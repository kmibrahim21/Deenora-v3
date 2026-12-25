// Native Android push fan-out helper (WebView app).
//
// Background: parent "push" notifications today are LOCAL only — Supabase Realtime
// event -> Service Worker showNotification() while the page is open. Android WebView
// cannot render ServiceWorker notifications and cannot be woken when closed.
// This helper routes the same events through NATIVE FCM instead:
//
//  1. registerNativePushToken(...) — call once after parent login. Reads the native
//     FCM token via the Android JS bridge and registers it WITH the parent's
//     student_id + guardian phone, so the server can target this device later.
//  2. pushToParents(...) — call after creating a notice / diary / chat message /
//     result announcement. Fire-and-forget: the server resolves recipient phones,
//     matches registered device tokens, and sends FCM data messages.

export type PushTarget =
  | { type: 'class'; class_name: string }
  | { type: 'all' }
  | { type: 'students'; student_ids: string[] }
  | { type: 'phones'; phones: string[] };

export interface PushToParentsOptions {
  institution_id?: string;
  /** Explicit target. If omitted, conversation_id / class_name is used for targeting. */
  target?: PushTarget;
  /** Chat conversation id, e.g. "class-group-<id>", "general", or a student id / phone for direct chats */
  conversation_id?: string;
  /** Message class_name, e.g. "All", "APP_NOTICE", "APP_SYLLABUS_<class>", or a class name */
  class_name?: string;
  title: string;
  body: string;
  /** Sender's student id / phone — excluded from recipients */
  sender_id?: string;
}

/** Fire-and-forget: notify parent Android apps about a new notice/diary/chat/result. */
export function pushToParents(opts: PushToParentsOptions): void {
  try {
    if (typeof window === 'undefined' || !opts.institution_id) return;
    fetch('/api/call?action=send_notification_push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send_notification_push', ...opts }),
    }).catch(() => {});
  } catch {}
}

let lastRegisterKey = '';
const FCM_REG_CACHE_KEY = 'deenora_fcm_last_reg_v1';
const FCM_REG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function isRecentlyRegistered(key: string): boolean {
  if (key === lastRegisterKey) return true;
  try {
    const raw = localStorage.getItem(FCM_REG_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed?.key === key && typeof parsed?.ts === 'number' && Date.now() - parsed.ts < FCM_REG_TTL_MS) {
      lastRegisterKey = key;
      return true;
    }
  } catch {}
  return false;
}

function markRegistered(key: string): void {
  lastRegisterKey = key;
  try {
    localStorage.setItem(FCM_REG_CACHE_KEY, JSON.stringify({ key, ts: Date.now() }));
  } catch {}
}

/**
 * Register the Android WebView app's native FCM token, linked to the parent.
 * Call after parent login (ParentPortal). Re-sends whenever the
 * (token, phone, student_id, user_id, institution_id, device_id) combination changes
 * or after 24 hours have elapsed.
 */
export function registerNativePushToken(
  student_id?: string,
  guardian_phone?: string,
  institution_id?: string,
  user_id?: string
): void {
  try {
    if (typeof window === 'undefined') return;
    const w = window as any;
    const bridge = w.AndroidInterface;
    if (!bridge || typeof bridge.getFcmToken !== 'function') return; // not in Android app

    // 1. Resolve device_id: native bridge first, then localStorage (generate crypto.randomUUID if missing)
    let device_id = '';
    try {
      if (typeof bridge.getDeviceId === 'function') {
        device_id = bridge.getDeviceId() || '';
      }
    } catch {}
    if (!device_id) {
      try {
        device_id = localStorage.getItem('deenora_device_id') || '';
        if (!device_id) {
          device_id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `dev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
          localStorage.setItem('deenora_device_id', device_id);
        }
      } catch {}
    }

    // 2. Save identity to native preferences if available
    try {
      if (typeof bridge.savePushIdentity === 'function') {
        bridge.savePushIdentity(guardian_phone || null, student_id || null, institution_id || null);
      }
    } catch {}

    let attempts = 0;
    const tryRegister = () => {
      attempts++;
      let token = '';
      try {
        token = bridge.getFcmToken() || '';
      } catch {}
      const key = `${token}|${guardian_phone || ''}|${student_id || ''}|${user_id || ''}|${institution_id || ''}|${device_id || ''}`;
      if (token && !isRecentlyRegistered(key)) {
        lastRegisterKey = key;
        fetch('/api/call?action=register_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register_token',
            token,
            device_id: device_id || undefined,
            student_id: student_id || undefined,
            user_id: user_id || undefined,
            phone: guardian_phone || undefined,
            institution_id: institution_id || undefined,
          }),
        })
          .then((res) => {
            if (res.ok) {
              markRegistered(key);
            } else {
              lastRegisterKey = '';
            }
          })
          .catch(() => {
            // allow retry on network failure
            lastRegisterKey = '';
          });
      } else if (!token && attempts < 5) {
        setTimeout(tryRegister, 2000);
      }
    };
    tryRegister();
  } catch {}
}
