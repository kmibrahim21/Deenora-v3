import { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import * as crypto from 'crypto';
import https from 'https';

const agent = new https.Agent({
  keepAlive: true
});

// In-memory rate limits and OTP verification attempt lockouts
const otpRequestRateMap = new Map<string, number[]>();
const otpVerifyFailureMap = new Map<string, { count: number; lockUntil: number }>();

const OTP_REQ_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const OTP_MAX_REQ_PER_PHONE = 5;
const OTP_MAX_REQ_PER_IP = 15;
const OTP_MAX_VERIFY_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60 * 1000;

function getClientIp(req: VercelRequest): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : String(xff || req.socket?.remoteAddress || 'unknown');
  return raw.split(',')[0].trim().slice(0, 64) || 'unknown';
}

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const timestamps = (otpRequestRateMap.get(key) || []).filter(ts => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    otpRequestRateMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  otpRequestRateMap.set(key, timestamps);
  if (otpRequestRateMap.size > 2000) {
    for (const [k, list] of otpRequestRateMap.entries()) {
      if (list.every(ts => now - ts >= windowMs)) otpRequestRateMap.delete(k);
    }
  }
  return true;
}

function timingSafeOtpMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isOtpLocked(phone: string): boolean {
  const entry = otpVerifyFailureMap.get(phone);
  if (!entry) return false;
  if (entry.lockUntil > Date.now()) return true;
  if (entry.lockUntil > 0 && entry.lockUntil <= Date.now()) {
    otpVerifyFailureMap.delete(phone);
  }
  return false;
}

function recordOtpFailure(phone: string): number {
  const now = Date.now();
  const prev = otpVerifyFailureMap.get(phone);
  const nextCount = (prev && prev.lockUntil <= now ? prev.count : (prev?.count || 0)) + 1;
  const lockUntil = nextCount >= OTP_MAX_VERIFY_ATTEMPTS ? now + OTP_LOCKOUT_MS : 0;
  otpVerifyFailureMap.set(phone, { count: nextCount, lockUntil });
  return nextCount;
}

function clearOtpFailures(phone: string): void {
  otpVerifyFailureMap.delete(phone);
}

export const convertBnToEnDigits = (str: string): string => {
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(str || '').replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
};

export const normalizePhone = (phone: string): string => {
  let clean = convertBnToEnDigits(phone).replace(/\D/g, '');
  if (clean.length === 13 && clean.startsWith('880')) {
    clean = clean.substring(2);
  }
  if (clean.length === 10 && clean.startsWith('1')) {
    clean = '0' + clean;
  }
  return clean;
};

async function sendSMS(phone: string, text: string, institutionId?: string): Promise<{ success: boolean; response?: any; provider?: string; error?: string }> {
  try {
    const supabase = getSupabaseAdmin();
    let sysSettings: any = {
      reve_api_key: process.env.REVE_API_KEY || '',
      reve_secret_key: process.env.REVE_SECRET_KEY || '',
      reve_caller_id: process.env.REVE_CALLER_ID || '1234',
      reve_client_id: process.env.REVE_CLIENT_ID || '',
      automas_api_key: process.env.AUTOMAS_API_KEY || '',
      automas_non_masking_sender_id: process.env.AUTOMAS_NON_MASKING_SENDER_ID || ''
    };

    const { data: sysData } = await supabase
      .from('system_settings')
      .select('*')
      .eq('id', '00000000-0000-0000-0000-000000000001')
      .maybeSingle();
    if (sysData) sysSettings = { ...sysSettings, ...sysData };

    const clean = normalizePhone(phone);
    const normPhone = clean.startsWith('88') ? clean : `88${clean}`;

    // 1. Primary: Automas Non-Masking (as requested by user)
    const automasApiKey = (sysSettings.automas_api_key || '').trim();
    let automasSender = (sysSettings.automas_non_masking_sender_id || '').trim();
    if (automasSender.startsWith('0961')) automasSender = `88${automasSender}`;

    if (automasApiKey && automasSender) {
      try {
        const automasUrl = `https://api.automas.com.bd/smsapiv3?apikey=${encodeURIComponent(automasApiKey)}&sender=${encodeURIComponent(automasSender)}&msisdn=${encodeURIComponent(normPhone)}&smstext=${encodeURIComponent(text)}&type=unicode&smsformat=8`;
        console.log(`[Password Reset SMS] Sending via Automas Non-Masking to ${normPhone} with sender ${automasSender}`);
        
        const autoRes = await fetch(automasUrl, { signal: AbortSignal.timeout(8000) });
        const autoText = await autoRes.text();
        console.log('[Password Reset SMS] Automas response:', autoText);

        let parsed: any = null;
        try { parsed = JSON.parse(autoText); } catch (e) {}

        const firstResp = Array.isArray(parsed?.response) ? parsed.response[0] : null;
        const statusVal = firstResp ? Number(firstResp.status) : (parsed?.status !== undefined ? Number(parsed.status) : NaN);

        if (statusVal === 0 || autoText.includes('"status":0') || autoText.toLowerCase().includes('success')) {
          return { success: true, provider: 'automas', response: autoText };
        }
        console.warn('[Password Reset SMS] Automas returned non-zero status, attempting fallback to Reve...');
      } catch (autoErr: any) {
        console.warn('[Password Reset SMS] Automas error, falling back to Reve:', autoErr?.message);
      }
    }

    // 2. Fallback: REVE SMS Gateway
    const reveApiKey = (sysSettings.reve_api_key || '').trim();
    const reveSecretKey = (sysSettings.reve_secret_key || '').trim();
    if (!reveApiKey || !reveSecretKey) {
      return { success: false, error: 'SMS gateway credentials are not configured' };
    }

    return new Promise((resolve) => {
      const reveSenderId = (sysSettings.reve_caller_id || sysSettings.reve_client_id || '1234').trim() || '1234';

      const url = `https://smpp.revesms.com:7790/sendtext?apikey=${encodeURIComponent(reveApiKey)}&secretkey=${encodeURIComponent(reveSecretKey)}&callerID=${encodeURIComponent(reveSenderId)}&toUser=${encodeURIComponent(normPhone)}&messageContent=${encodeURIComponent(text)}&type=3`;

      console.log(`[Password Reset SMS] Fallback dispatch via Reve to ${normPhone} with callerID: ${reveSenderId}`);

      const req = https.get(url, { agent }, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          console.log('[Password Reset SMS] Reve Response:', data);
          resolve({ success: true, provider: 'reve', response: data });
        });
      });

      req.on('error', (err) => {
        console.error('[Password Reset SMS] Reve Network Error:', err);
        resolve({ success: false, error: err.message });
      });

      req.setTimeout(10000, () => {
        req.destroy();
        resolve({ success: false, error: 'SMS Gateway Timeout' });
      });
    });
  } catch (err: any) {
    console.error('Error in sendSMS wrapper:', err);
    return { success: false, error: err.message };
  }
}

interface AdminAccountMatch {
  userId: string;
  institutionId: string;
  userEmail: string | null;
  institutionName: string;
}

async function findAdminAccountByPhone(inputPhone: string): Promise<AdminAccountMatch | null> {
  const supabase = getSupabaseAdmin();
  const searchPhone = normalizePhone(inputPhone);
  const last10Digits = searchPhone.slice(-10);
  const last8Digits = searchPhone.slice(-8);
  const last6Digits = searchPhone.slice(-6);

  if (searchPhone.length < 10) return null;

  console.log(`[Admin Account Search] Looking up phone: "${inputPhone}", normalized: "${searchPhone}", last10: "${last10Digits}"`);

  // 1. Fetch Candidate Institutions
  // To avoid PostgREST .or() URL percent-encoding bugs where % followed by digits is treated as hex escape,
  // we do a direct safe ilike search using the last 6 digits, or query all institutions if small table.
  let candidateInsts: any[] = [];
  try {
    const { data: byLike, error: likeErr } = await supabase
      .from('institutions')
      .select('id, name, phone, email, contact_email')
      .ilike('phone', `%${last6Digits}%`)
      .limit(50);
    
    if (!likeErr && byLike) {
      candidateInsts.push(...byLike);
    }
  } catch (e) {
    console.warn('[Admin Account Search] ilike phone error:', e);
  }

  // Also query recent institutions just in case phone has spaces or formatting that broke the substring
  if (candidateInsts.length === 0) {
    try {
      const { data: allInsts } = await supabase
        .from('institutions')
        .select('id, name, phone, email, contact_email')
        .order('created_at', { ascending: false })
        .limit(200);
      if (allInsts) candidateInsts.push(...allInsts);
    } catch (e) {}
  }

  // Filter candidate institutions in JavaScript with full normalization
  const matchedInsts = candidateInsts.filter(inst => {
    if (!inst.phone) return false;
    const clean = normalizePhone(String(inst.phone));
    return clean === searchPhone ||
           clean.endsWith(last10Digits) ||
           clean.includes(last10Digits) ||
           clean.endsWith(last8Digits);
  });

  console.log(`[Admin Account Search] Found ${matchedInsts.length} matching institutions for ${searchPhone}`);

  for (const inst of matchedInsts) {
    // Check A: Profile with institution_id
    try {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, role, institution_id')
        .eq('institution_id', inst.id)
        .order('created_at', { ascending: false });

      if (profiles && profiles.length > 0) {
        const adminProfile = profiles.find(p => ['madrasah_admin', 'super_admin', 'admin', 'manager'].includes(p.role)) || profiles[0];
        const { data: authUser } = await supabase.auth.admin.getUserById(adminProfile.id);
        return {
          userId: adminProfile.id,
          institutionId: inst.id,
          userEmail: authUser?.user?.email || inst.email || null,
          institutionName: inst.name || 'Institution'
        };
      }
    } catch (e) {}

    // Check B: Direct institution ID as User ID
    try {
      const { data: authUser } = await supabase.auth.admin.getUserById(inst.id);
      if (authUser?.user?.id) {
        return {
          userId: authUser.user.id,
          institutionId: inst.id,
          userEmail: authUser.user.email || inst.email || null,
          institutionName: inst.name || 'Institution'
        };
      }
    } catch (e) {}

    // Check C: Institution email matched to Auth User
    if (inst.email) {
      try {
        const { data: userList } = await supabase.auth.admin.listUsers();
        const matchedUser = userList?.users?.find(u => u.email?.trim().toLowerCase() === inst.email.trim().toLowerCase());
        if (matchedUser) {
          return {
            userId: matchedUser.id,
            institutionId: inst.id,
            userEmail: matchedUser.email || null,
            institutionName: inst.name || 'Institution'
          };
        }
      } catch (e) {}
    }
  }

  // 2. Direct Fallback: Check Profiles table directly by phone
  try {
    const { data: candidateProfiles } = await supabase
      .from('profiles')
      .select('id, role, institution_id, phone')
      .limit(100);

    if (candidateProfiles) {
      const matchedProfile = candidateProfiles.find((p: any) => {
        if (!p.phone) return false;
        const clean = normalizePhone(String(p.phone));
        return clean === searchPhone || clean.endsWith(last10Digits);
      });

      if (matchedProfile) {
        const { data: authUser } = await supabase.auth.admin.getUserById(matchedProfile.id);
        return {
          userId: matchedProfile.id,
          institutionId: matchedProfile.institution_id || matchedProfile.id,
          userEmail: authUser?.user?.email || null,
          institutionName: 'Admin Account'
        };
      }
    }
  } catch (e) {
    // phone column might not exist in profiles
  }

  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const { action } = req.body || {};
  const supabase = getSupabaseAdmin();

  if (action === 'request-otp') {
    const { phone, type } = req.body;
    if (!phone) return res.status(400).json({ error: 'ফোন নম্বর দেওয়া আবশ্যক।' });

    const searchPhone = normalizePhone(phone);
    if (searchPhone.length < 10) {
      return res.status(400).json({ error: 'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017...)' });
    }

    const clientIp = getClientIp(req);
    if (
      !checkRateLimit(`otp:ip:${clientIp}`, OTP_MAX_REQ_PER_IP, OTP_REQ_WINDOW_MS) ||
      !checkRateLimit(`otp:phone:${searchPhone}`, OTP_MAX_REQ_PER_PHONE, OTP_REQ_WINDOW_MS)
    ) {
      return res.status(429).json({ error: 'অতিরিক্ত ওটিপি অনুরোধ করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর আবার চেষ্টা করুন।' });
    }

    const adminMatch = await findAdminAccountByPhone(phone);

    if (!adminMatch) {
      return res.status(404).json({ error: 'এই ফোন নম্বরের সাথে কোনো নিবন্ধিত অ্যাডমিন অ্যাকাউন্ট পাওয়া যায়নি।' });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 mins validity

    const { error: otpError } = await supabase
      .from('otp_verifications')
      .insert({ identifier: searchPhone, otp, expires_at: expiresAt });

    if (otpError) {
      console.error('OTP DB Insert Error:', otpError);
      return res.status(500).json({ error: 'ডাটাবেস ত্রুটি! অনুগ্রহ করে পুনরায় চেষ্টা করুন।' });
    }

    clearOtpFailures(searchPhone);

    // Bengali OTP SMS strictly under 70 characters (Single SMS Unicode)
    const smsText = `দ্বীনোরা পাসওয়ার্ড রিসেট ওটিপি: ${otp}। মেয়াদ ১৫ মিনিট।`;
    const smsRes = await sendSMS(searchPhone, smsText, adminMatch.institutionId || undefined);

    if (!smsRes.success) {
      console.error('SMS Gateway Failure:', smsRes.error);
      return res.status(500).json({ error: `এসএমএস গেটওয়ে ত্রুটি: ${smsRes.error || 'Unknown'}` });
    }

    return res.status(200).json({
      success: true,
      message: 'আপনার ফোনে ওটিপি কোড পাঠানো হয়েছে।',
      userType: 'admin'
    });
  }

  if (action === 'verify-otp') {
    const { phone, otp } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: 'ফোন নম্বর এবং ওটিপি কোড আবশ্যক।' });

    const searchPhone = normalizePhone(phone);
    if (isOtpLocked(searchPhone)) {
      return res.status(429).json({ error: 'অনেকবার ভুল ওটিপি দেওয়ার কারণে সাময়িকভাবে ব্লক করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।' });
    }

    const cleanOtp = convertBnToEnDigits(String(otp)).trim();

    const { data: latestOtp } = await supabase
      .from('otp_verifications')
      .select('id, otp')
      .eq('identifier', searchPhone)
      .is('verified_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestOtp || !timingSafeOtpMatch(String(latestOtp.otp || ''), cleanOtp)) {
      recordOtpFailure(searchPhone);
      return res.status(400).json({ error: 'ভুল ওটিপি কোড অথবা কোডটির মেয়াদ শেষ হয়ে গেছে। আপনার মোবাইলে আসা সর্বশেষ ৬ ডিজিটের কোডটি দিন।' });
    }

    clearOtpFailures(searchPhone);
    return res.status(200).json({ success: true, message: 'ওটিপি কোড সফলভাবে যাচাই হয়েছে।' });
  }

  if (action === 'verify-otp-reset') {
    const { phone, otp, newPassword, type } = req.body;
    if (!phone || !otp || !newPassword) {
      return res.status(400).json({ error: 'সবগুলো তথ্য পূরণ করা আবশ্যক।' });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
    }

    const searchPhone = normalizePhone(phone);
    if (isOtpLocked(searchPhone)) {
      return res.status(429).json({ error: 'অনেকবার ভুল ওটিপি দেওয়ার কারণে সাময়িকভাবে ব্লক করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।' });
    }

    const cleanOtp = convertBnToEnDigits(String(otp)).trim();

    const { data: latestOtp } = await supabase
      .from('otp_verifications')
      .select('id, otp')
      .eq('identifier', searchPhone)
      .is('verified_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestOtp || !timingSafeOtpMatch(String(latestOtp.otp || ''), cleanOtp)) {
      recordOtpFailure(searchPhone);
      return res.status(400).json({ error: 'ভুল ওটিপি কোড অথবা কোডটির মেয়াদ শেষ হয়ে গেছে।' });
    }

    clearOtpFailures(searchPhone);

    // Mark all pending OTPs for this phone as verified upon successful reset
    await supabase.from('otp_verifications').update({ verified_at: new Date().toISOString() }).eq('identifier', searchPhone).is('verified_at', null);

    const adminMatch = await findAdminAccountByPhone(phone);

    if (!adminMatch?.userId) {
      return res.status(404).json({ error: 'অ্যাডমিন অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।' });
    }

    const updateRes = await supabase.auth.admin.updateUserById(adminMatch.userId, { password: newPassword });
    if (updateRes.error) {
      console.error('Failed to update Supabase admin auth:', updateRes.error);
      return res.status(500).json({ error: 'অ্যাডমিন পাসওয়ার্ড আপডেট করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।' });
    }

    const adminEmail = updateRes.data.user.email || adminMatch.userEmail || '';

    return res.status(200).json({
      success: true,
      message: 'পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে!',
      adminEmail: adminEmail || undefined
    });
  }

  if (action === 'admin-login' || action === 'login') {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'ইমেইল এবং পাসওয়ার্ড দেওয়া আবশ্যক।' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const rawPassword = String(password);
    const normalizeShortAuthPassword = (raw: string) =>
      raw.length > 0 && raw.length < 6 ? `${raw}__dnra` : raw;

    try {
      const primaryPassword = normalizeShortAuthPassword(rawPassword);
      let { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: primaryPassword
      });

      if (
        authError &&
        primaryPassword !== rawPassword &&
        String(authError.message || '').includes('Invalid login credentials')
      ) {
        const retryRes = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: rawPassword
        });
        authData = retryRes.data;
        authError = retryRes.error;
      }

      if (authError || !authData?.user) {
        console.error('Server-side auth login error:', authError);
        const errMsg = authError?.message || '';
        if (errMsg.includes('Invalid login credentials')) {
          return res.status(400).json({ error: 'ভুল পাসওয়ার্ড অথবা ইমেইল দিয়েছেন।' });
        }
        if (errMsg.includes('Email not confirmed')) {
          return res.status(400).json({ error: 'ইমেইল এখনও ভেরিফাই করা হয়নি।' });
        }
        return res.status(400).json({ error: authError?.message || 'লগইন ফেইল্ড হয়েছে।' });
      }

      return res.status(200).json({
        success: true,
        user: authData.user,
        session: authData.session
      });
    } catch (err: any) {
      console.error('Auth handler login exception:', err);
      return res.status(500).json({ error: err.message || 'সার্ভারে সমস্যা হচ্ছে, অনুগ্রহ করে পরে চেষ্টা করুন।' });
    }
  }

  return res.status(404).json({ error: 'Action not found' });
}
