import crypto from 'crypto';
import { getSupabaseAdmin } from './supabase-admin.js';

export interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface NotifySuperAdminPendingVoiceParams {
  institutionId?: string | null;
  institutionName?: string | null;
  voiceId?: string | null;
  voiceTitle?: string | null;
  resolveServiceAccount?: () => Promise<FirebaseServiceAccount | null>;
  getAccessToken?: (sa: FirebaseServiceAccount) => Promise<string | null>;
  getExtraTokensForUsers?: (userIds: string[]) => string[];
}

export interface NotifySuperAdminPendingVoiceResult {
  success: boolean;
  sent: number;
  totalTokens?: number;
  pruned?: number;
  reason?: string;
}

let cachedPushAccessToken: { token: string; expiresAt: number; projectId: string } | null = null;

function normalizePrivateKey(k: string): string {
  let key = (k || '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r/g, '');
}

export function parseFirebaseServiceAccountFromEnv(): FirebaseServiceAccount | null {
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (raw) {
      let trimmed = typeof raw === 'string' ? raw.trim() : '';
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        trimmed = trimmed.slice(1, -1).replace(/\\"/g, '"');
      }
      const parsed = trimmed.startsWith('{')
        ? JSON.parse(trimmed)
        : JSON.parse(Buffer.from(trimmed, 'base64').toString('utf8'));
      if (parsed.client_email && parsed.private_key && parsed.project_id) {
        return {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: normalizePrivateKey(parsed.private_key),
        };
      }
    }
  } catch (e) {
    console.warn('[SuperAdminPush] Error parsing FIREBASE_SERVICE_ACCOUNT:', e);
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: normalizePrivateKey(privateKey),
    };
  }

  return null;
}

async function getFirebaseV1AccessTokenForSa(serviceAccount: FirebaseServiceAccount): Promise<string | null> {
  try {
    if (
      cachedPushAccessToken &&
      cachedPushAccessToken.projectId === serviceAccount.project_id &&
      Date.now() < cachedPushAccessToken.expiresAt - 60000
    ) {
      return cachedPushAccessToken.token;
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 3600;
    const header = { alg: 'RS256', typ: 'JWT' };
    const claimSet = {
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp,
      iat,
    };

    const cleanPrivateKey = normalizePrivateKey(serviceAccount.private_key);
    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedClaimSet = Buffer.from(JSON.stringify(claimSet)).toString('base64url');
    const signatureInput = `${encodedHeader}.${encodedClaimSet}`;

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signatureInput);
    const signature = signer.sign(cleanPrivateKey, 'base64url');
    const jwt = `${signatureInput}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      console.warn('[SuperAdminPush] OAuth token fetch error:', err);
      return null;
    }

    const data = await res.json();
    if (data?.access_token) {
      cachedPushAccessToken = {
        token: data.access_token,
        projectId: serviceAccount.project_id,
        expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
      };
      return data.access_token;
    }
    return null;
  } catch (e) {
    console.warn('[SuperAdminPush] Error generating Firebase v1 token:', e);
    return null;
  }
}

function hasVoiceOrAllPermission(perms: any): boolean {
  if (!perms) return false;
  if (typeof perms === 'string') {
    const s = perms.toLowerCase();
    return s.includes('voice') || s.includes('all');
  }
  if (Array.isArray(perms)) {
    return perms.some((p) => {
      const s = String(p || '').toLowerCase();
      return s.includes('voice') || s === 'all' || s === 'all_access';
    });
  }
  if (typeof perms === 'object') {
    if (
      perms.all === true ||
      perms.all_access === true ||
      perms.voice === true ||
      perms.voice_dashboard === true ||
      perms.can_use_voice_call === true ||
      perms.approve_voice === true
    ) {
      return true;
    }
    return Object.entries(perms).some(
      ([k, v]) => Boolean(v) && (k.toLowerCase().includes('voice') || k === 'all' || k === 'all_access')
    );
  }
  return false;
}

export async function notifySuperAdminPendingVoice(
  params: NotifySuperAdminPendingVoiceParams
): Promise<NotifySuperAdminPendingVoiceResult> {
  try {
    const supabase = getSupabaseAdmin();

    // 1. Resolve institution name if not provided
    let resolvedInstName = String(params.institutionName || '').trim();
    if (!resolvedInstName && params.institutionId) {
      try {
        const { data: instRow } = await supabase
          .from('institutions')
          .select('name')
          .eq('id', params.institutionId)
          .maybeSingle();
        if (instRow?.name) {
          resolvedInstName = String(instRow.name).trim();
        }
      } catch {
        // Non-fatal
      }
    }

    // 2. Collect all Super Admin & voice-permitted Manager user IDs
    const [profilesRes, superInstsRes, sysSettingsRes] = await Promise.all([
      supabase.from('profiles').select('id, role, permissions, is_active').in('role', ['super_admin', 'manager']),
      supabase.from('institutions').select('id').eq('is_super_admin', true),
      supabase
        .from('system_settings')
        .select('manager_permissions')
        .eq('id', '00000000-0000-0000-0000-000000000001')
        .maybeSingle(),
    ]);

    const globalManagerPerms =
      sysSettingsRes?.data?.manager_permissions && typeof sysSettingsRes.data.manager_permissions === 'object'
        ? sysSettingsRes.data.manager_permissions
        : {};

    const superAdminUserIds = new Set<string>();

    for (const p of profilesRes?.data || []) {
      if (!p?.id || p.is_active === false) continue;
      if (p.role === 'super_admin') {
        superAdminUserIds.add(String(p.id));
        continue;
      }
      if (p.role === 'manager') {
        const pPerms = p.permissions;
        if (typeof pPerms === 'object' && pPerms !== null && !Array.isArray(pPerms)) {
          const merged = { ...globalManagerPerms, ...pPerms };
          if (hasVoiceOrAllPermission(merged)) {
            superAdminUserIds.add(String(p.id));
          }
        } else if (hasVoiceOrAllPermission(pPerms) || hasVoiceOrAllPermission(globalManagerPerms)) {
          superAdminUserIds.add(String(p.id));
        }
      }
    }

    for (const inst of superInstsRes?.data || []) {
      if (inst?.id) {
        superAdminUserIds.add(String(inst.id));
      }
    }

    const userIds = Array.from(superAdminUserIds);
    if (userIds.length === 0) {
      return { success: true, sent: 0, totalTokens: 0, reason: 'no_super_admins' };
    }

    // 3. Fetch latest FCM tokens for collected user IDs (deduplicated, newest first)
    const tokenSet = new Set<string>();

    if (params.getExtraTokensForUsers) {
      for (const tok of params.getExtraTokensForUsers(userIds) || []) {
        if (tok && typeof tok === 'string') tokenSet.add(tok);
      }
    }

    const { data: tokenRows } = await supabase
      .from('device_tokens')
      .select('fcm_token, user_id, updated_at')
      .in('user_id', userIds)
      .order('updated_at', { ascending: false });

    for (const row of tokenRows || []) {
      if (row?.fcm_token && typeof row.fcm_token === 'string') {
        tokenSet.add(row.fcm_token);
      }
    }

    const finalTokens = Array.from(tokenSet).filter(Boolean);
    if (finalTokens.length === 0) {
      return { success: true, sent: 0, totalTokens: 0, reason: 'no_device_tokens' };
    }

    // 4. Resolve Firebase Service Account & OAuth access token
    const effectiveSa = params.resolveServiceAccount
      ? await params.resolveServiceAccount()
      : parseFirebaseServiceAccountFromEnv();

    if (!effectiveSa) {
      return { success: false, sent: 0, totalTokens: finalTokens.length, reason: 'missing_firebase_service_account' };
    }

    const fcmAccessToken = params.getAccessToken
      ? await params.getAccessToken(effectiveSa)
      : await getFirebaseV1AccessTokenForSa(effectiveSa);

    if (!fcmAccessToken) {
      return { success: false, sent: 0, totalTokens: finalTokens.length, reason: 'missing_firebase_access_token' };
    }

    // 5. Build & send high-priority FCM v1 push notifications
    const cleanInstName = resolvedInstName.replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    const cleanVoiceTitle = String(params.voiceTitle || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    const notifTitle = '🎙️ নতুন পেন্ডিং ভয়েস রিকোয়েস্ট';
    const notifBody = `${cleanInstName || 'একটি প্রতিষ্ঠান'} নতুন ভয়েস "${cleanVoiceTitle || 'Voice'}" অনুমোদনের জন্য জমা দিয়েছে।`;
    const fcmData: Record<string, string> = {
      type: 'pending_voice',
      voice_id: String(params.voiceId || ''),
      institution_id: String(params.institutionId || ''),
      institution_name: cleanInstName,
      target_view: 'account',
    };

    let sentCount = 0;
    const deadTokens: string[] = [];

    await Promise.all(
      finalTokens.map(async (tok) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        try {
          const r = await fetch(`https://fcm.googleapis.com/v1/projects/${effectiveSa.project_id}/messages:send`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${fcmAccessToken}`,
            },
            body: JSON.stringify({
              message: {
                token: tok,
                android: {
                  priority: 'HIGH',
                  ttl: '3600s',
                  notification: {
                    title: notifTitle,
                    body: notifBody,
                    sound: 'default',
                    channel_id: 'deenora_general_alerts',
                    notification_priority: 'PRIORITY_HIGH',
                    default_sound: true,
                    default_vibrate_timings: true,
                  },
                },
                notification: {
                  title: notifTitle,
                  body: notifBody,
                },
                data: fcmData,
              },
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (r.ok) {
            sentCount++;
          } else {
            const errBody = await r.text().catch(() => '');
            if (
              r.status === 404 ||
              r.status === 410 ||
              errBody.includes('UNREGISTERED') ||
              errBody.includes('registration-token-not-registered') ||
              errBody.includes('NOT_FOUND')
            ) {
              deadTokens.push(tok);
            }
          }
        } catch {
          clearTimeout(timer);
          // Non-fatal: continue other tokens
        }
      })
    );

    // 6. Prune UNREGISTERED / invalid FCM tokens (best-effort)
    if (deadTokens.length > 0) {
      try {
        await supabase.from('device_tokens').delete().in('fcm_token', deadTokens);
      } catch (pruneErr) {
        console.warn('[SuperAdminPush] Dead token prune notice:', pruneErr);
      }
    }

    return {
      success: true,
      sent: sentCount,
      totalTokens: finalTokens.length,
      pruned: deadTokens.length,
    };
  } catch (err) {
    console.warn('[SuperAdminPush] Non-fatal notification error:', err);
    return { success: false, sent: 0, reason: 'unexpected_error' };
  }
}
