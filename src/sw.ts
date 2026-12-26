// Deenora Unified Service Worker (PWA Caching + Push Notifications + Voice Call Alerts)
// Compiled by vite-plugin-pwa (strategies: 'injectManifest') into dist/sw.js

interface PrecacheEntry {
  url: string;
  revision?: string | null;
}

interface SWNotification {
  data?: any;
  close(): void;
}

interface SWWindowClient {
  url: string;
  focus?: () => Promise<SWWindowClient>;
  postMessage: (message: any) => void;
}

interface SWClients {
  claim: () => Promise<void>;
  matchAll: (options?: { type?: string; includeUncontrolled?: boolean }) => Promise<SWWindowClient[]>;
  openWindow?: (url: string) => Promise<SWWindowClient | null>;
}

interface SWRegistration {
  showNotification: (title: string, options?: Record<string, any>) => Promise<void>;
  getNotifications: (filter?: { tag?: string }) => Promise<SWNotification[]>;
}

interface SWExtendableEvent extends Event {
  waitUntil: (promise: Promise<any>) => void;
}

interface SWFetchEvent extends SWExtendableEvent {
  request: Request;
  respondWith: (response: Promise<Response> | Response) => void;
}

interface SWMessageEvent extends SWExtendableEvent {
  data: any;
}

interface SWPushEvent extends SWExtendableEvent {
  data?: {
    json: () => any;
    text: () => string;
  };
}

interface SWNotificationEvent extends SWExtendableEvent {
  notification: SWNotification;
  action: string;
}

interface SWGlobalScope {
  __WB_MANIFEST?: Array<string | PrecacheEntry>;
  location: Location;
  clients: SWClients;
  registration: SWRegistration;
  skipWaiting: () => Promise<void>;
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

const sw = self as unknown as SWGlobalScope;

// Injected by vite-plugin-pwa (injectManifest) at build time
const PRECACHE_MANIFEST: Array<string | PrecacheEntry> = (self as any).__WB_MANIFEST || [];

function computeBuildHash(entries: Array<string | PrecacheEntry>): string {
  if (!Array.isArray(entries) || entries.length === 0) return 'dev';
  let hash = 2166136261;
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const str = typeof item === 'string' ? item : `${item.url}:${item.revision || ''}`;
    for (let j = 0; j < str.length; j++) {
      hash ^= str.charCodeAt(j);
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(36);
}

const BUILD_ID = computeBuildHash(PRECACHE_MANIFEST);
const SHELL_CACHE = `deenora-shell-${BUILD_ID}`;
const RUNTIME_CACHE = `deenora-runtime-${BUILD_ID}`;
const CORE_SHELL_ASSETS = ['/Deenora192.png', '/Deenora512.png', '/manifest.webmanifest'];

// Install: precache lightweight shell icons/manifest and activate immediately
sw.addEventListener('install', (event: SWExtendableEvent) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          CORE_SHELL_ASSETS.map((url) =>
            fetch(url, { cache: 'no-store' })
              .then((res) => (res.ok ? cache.put(url, res) : undefined))
              .catch(() => undefined)
          )
        )
      )
      .then(() => sw.skipWaiting())
  );
});

// Activate: purge all outdated caches (including legacy workbox/deenora caches) and claim clients
sw.addEventListener('activate', (event: SWExtendableEvent) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== SHELL_CACHE && key !== RUNTIME_CACHE) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          })
        )
      )
      .then(() => sw.clients.claim())
      .then(() => {
        console.log(`[Deenora SW] Activated (${BUILD_ID}) and claimed clients`);
      })
  );
});

// Fetch: Network-First for HTML navigations & manifest, Cache-First for hashed immutable assets & fonts
sw.addEventListener('fetch', (event: SWFetchEvent) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const isSameOrigin = url.origin === sw.location.origin;

  // Never intercept backend APIs, biometric device endpoints, or auth callbacks
  if (
    isSameOrigin &&
    (url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/iclock') ||
      url.pathname.startsWith('/hdata.aspx') ||
      url.pathname.startsWith('/ebkn') ||
      url.pathname.startsWith('/fkweb') ||
      url.pathname.startsWith('/ISAPI/'))
  ) {
    return;
  }

  // 1. HTML Navigation Requests: STRICT Network-First (7s timeout) so new deployments are picked up without stalling on weak 4G
  if (
    request.mode === 'navigate' ||
    (isSameOrigin && (url.pathname === '/' || url.pathname === '/index.html'))
  ) {
    event.respondWith(
      (async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 7000);
        try {
          const networkRes = await fetch(request, { cache: 'no-store', signal: controller.signal });
          clearTimeout(timeoutId);
          const contentType = networkRes.headers.get('content-type') || '';
          if (networkRes.ok && contentType.includes('text/html')) {
            const copy = networkRes.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          }
          return networkRes;
        } catch {
          clearTimeout(timeoutId);
          const cached = await caches.match('/index.html', { ignoreSearch: true });
          if (cached) return cached;
          return new Response('Offline — please check your internet connection and retry.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })()
    );
    return;
  }

  // 2. Web App Manifest: Network-First with cache fallback
  if (isSameOrigin && url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((networkRes) => {
          const contentType = networkRes.headers.get('content-type') || '';
          if (networkRes.ok && !contentType.includes('text/html')) {
            const copy = networkRes.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/manifest.webmanifest', copy)).catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cached = await caches.match('/manifest.webmanifest', { ignoreSearch: true });
          return cached || fetch(request);
        })
    );
    return;
  }

  // 3. Hashed Vite static assets (/assets/*): Cache-First (never cache HTML error pages; notify clients on stale 404)
  if (isSameOrigin && url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
          const networkRes = await fetch(request);
          const contentType = networkRes.headers.get('content-type') || '';
          if (networkRes.status === 404 || contentType.includes('text/html')) {
            sw.clients
              .matchAll({ type: 'window', includeUncontrolled: true })
              .then((clients) => {
                clients.forEach((client) => {
                  try {
                    client.postMessage({ type: 'STALE_ASSET_404', url: request.url });
                  } catch {
                    // ignore client postMessage errors
                  }
                });
              })
              .catch(() => {});
          } else if (networkRes.ok) {
            cache.put(request, networkRes.clone()).catch(() => {});
          }
          return networkRes;
        } catch {
          return new Response('Asset unavailable', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })
    );
    return;
  }

  // 4. Google Fonts: Cache-First
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkRes = await fetch(request);
        if (networkRes.ok || networkRes.type === 'opaque') {
          cache.put(request, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      })
    );
    return;
  }

  // 5. Same-origin app icons: Stale-While-Revalidate
  if (isSameOrigin && /\.(?:png|jpg|jpeg|svg|ico|webp)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((networkRes) => {
            if (networkRes.ok) {
              cache.put(request, networkRes.clone()).catch(() => {});
            }
            return networkRes;
          })
          .catch(() => cached);
        return cached || (await networkPromise) || fetch(request);
      })
    );
  }
});

// ============================================================================
// Incoming Voice Calls & Push Notification Handlers (Preserved 100%)
// ============================================================================

// Helper to display incoming call notification on lock screen / mobile screen
function showCallNotification(payload: Record<string, any>) {
  const callerName = payload.callerName || payload.caller || 'শিক্ষা প্রতিষ্ঠান';
  const studentName = payload.studentName ? `শিক্ষার্থী: ${payload.studentName}` : '';
  const callId = payload.callId || '';

  const title = `📞 ইনকামিং কল: ${callerName}`;
  const body = studentName
    ? `${studentName}\nরিসিভ করতে এখানে ট্যাপ করুন`
    : 'প্রতিষ্ঠান থেকে ভয়েস কল আসছে | রিসিভ করতে ট্যাপ করুন';

  const options = {
    body,
    icon: payload.icon || '/Deenora192.png',
    badge: '/Deenora192.png',
    tag: 'incoming-voice-call',
    renotify: true,
    requireInteraction: true, // Remains on mobile screen / lock screen until answered
    vibrate: [1000, 400, 1000, 400, 1000, 400, 1200],
    timestamp: Date.now(),
    silent: false,
    importance: 'high',
    priority: 2,
    data: {
      type: 'incoming_call',
      callId,
      url: `/?action=accept_call&call_id=${callId}&t=${Date.now()}`
    },
    actions: [
      { action: 'answer', title: '📞 রিসিভ করুন' },
      { action: 'decline', title: '❌ কেটে দিন' }
    ]
  };

  return sw.registration.showNotification(title, options);
}

// Dismiss active incoming call notification when call ends or is answered
function dismissCallNotification() {
  return sw.registration.getNotifications({ tag: 'incoming-voice-call' }).then((notifications) => {
    notifications.forEach((notif) => {
      try {
        notif.close();
      } catch {
        // ignore close errors
      }
    });
  });
}

// Handle client messages (e.g. from callService, pushNotification helpers, or PWA update prompt)
sw.addEventListener('message', (event: SWMessageEvent) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    event.waitUntil(sw.skipWaiting());
  } else if (event.data.type === 'SHOW_INCOMING_CALL') {
    event.waitUntil(showCallNotification(event.data));
  } else if (event.data.type === 'DISMISS_CALL_NOTIFICATION') {
    event.waitUntil(dismissCallNotification());
  }
});

// Handle push events sent from server/cloud or local broadcast
sw.addEventListener('push', (event: SWPushEvent) => {
  let data: Record<string, any> = {
    title: 'Deenora',
    body: 'নতুন মেসেজ এসেছে',
    icon: '/Deenora192.png'
  };
  try {
    if (event.data) {
      data = event.data.json();
    }
  } catch {
    if (event.data) {
      data.body = event.data.text();
    }
  }

  // Bulk Internet Voice Alert (Zero-Cost Broadcast) — strictly separated from 1-to-1 incoming_call
  if (
    data.type === 'auto_voice_alert' ||
    data.call_mode === 'internet_voice_broadcast' ||
    String(data.call_id || data.callId || '').startsWith('ivc_')
  ) {
    const callId = data.call_id || data.callId || '';
    const alertUrl =
      data.click_action ||
      data.url ||
      `/parent-portal?action=auto_voice_alert&call_id=${encodeURIComponent(callId)}`;
    const options = {
      body: data.body || 'প্রতিষ্ঠান থেকে একটি ভয়েস বার্তা এসেছে। শুনতে ট্যাপ করুন।',
      icon: data.icon || '/Deenora192.png',
      badge: '/Deenora192.png',
      tag: `auto-voice-alert-${callId || Date.now()}`,
      renotify: true,
      requireInteraction: true,
      vibrate: [400, 200, 400],
      data: {
        type: 'auto_voice_alert',
        call_id: callId,
        audio_url: data.audio_url || '',
        title: data.title || 'জরুরি ভয়েস বার্তা',
        body: data.body || '',
        institution_name: data.institution_name || '',
        url: alertUrl
      },
      actions: [{ action: 'open_voice_alert', title: '🔊 শুনুন' }]
    };
    event.waitUntil(
      sw.registration.showNotification(data.title || 'প্রতিষ্ঠান থেকে ভয়েস বার্তা', options)
    );
    return;
  }

  // Check if 1-to-1 incoming voice call push
  if (
    data.type === 'incoming_call' ||
    data.tag === 'incoming-voice-call' ||
    (data.title && String(data.title).includes('ইনকামিং'))
  ) {
    event.waitUntil(showCallNotification(data));
    return;
  }

  const options = {
    body: data.body,
    icon: data.icon || '/Deenora192.png',
    badge: '/Deenora192.png',
    vibrate: [200, 100, 200],
    data: {
      url: data.url || '/'
    },
    actions: [{ action: 'open', title: 'ওপেন করুন' }]
  };

  event.waitUntil(sw.registration.showNotification(data.title || 'Deenora', options));
});

// Handle notification click (Lock screen & heads-up interactive buttons)
sw.addEventListener('notificationclick', (event: SWNotificationEvent) => {
  event.notification.close();

  const notifData = event.notification.data || {};
  const action = event.action;
  const targetUrl = notifData.url || '/';

  event.waitUntil(
    sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // 0. Bulk Internet Voice Alert click -> open Parent Portal voice overlay (never 1-to-1 WebRTC)
      if (notifData.type === 'auto_voice_alert') {
        for (const client of windowClients) {
          if (client.url.includes(sw.location.origin)) {
            if ('focus' in client && client.focus) {
              client.focus();
            }
            client.postMessage({
              type: 'AUTO_VOICE_ALERT',
              call_id: notifData.call_id,
              audio_url: notifData.audio_url,
              title: notifData.title,
              body: notifData.body,
              institution_name: notifData.institution_name
            });
            return;
          }
        }
        if (sw.clients.openWindow) {
          return sw.clients.openWindow(targetUrl);
        }
        return;
      }

      // 1. If user clicked "❌ কেটে দিন"
      if (action === 'decline') {
        dismissCallNotification();
        for (const client of windowClients) {
          client.postMessage({
            type: 'REJECT_CALL_FROM_NOTIFICATION',
            callId: notifData.callId
          });
        }
        return;
      }

      // 2. If user clicked "📞 রিসিভ করুন" or clicked the main notification card on mobile screen
      for (const client of windowClients) {
        if (client.url.includes(sw.location.origin)) {
          if ('focus' in client && client.focus) {
            client.focus();
          }
          client.postMessage({
            type: 'ACCEPT_CALL_FROM_NOTIFICATION',
            callId: notifData.callId,
            action: action || 'incoming_call'
          });
          return;
        }
      }

      // 3. If app was not open in any active window, open window directly to call screen
      if (sw.clients.openWindow) {
        return sw.clients.openWindow(targetUrl);
      }
    })
  );
});

export {};
