import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { getSupabaseAdmin } from '../lib/supabase-admin.js';
import { notifySuperAdminEpsPayment } from '../lib/super-admin-push.js';

const SYSTEM_SETTINGS_ID = '00000000-0000-0000-0000-000000000001';
const EPS_LIVE_BASE_URL = 'https://pgapi.eps.com.bd';
const EPS_SANDBOX_BASE_URL = 'https://sandboxpgapi.eps.com.bd';

interface EpsCredentials {
  merchantId: string;
  storeId: string;
  userName: string;
  password: string;
  hashKey: string;
}

interface EpsVaultData {
  live?: Partial<EpsCredentials>;
  sandbox?: Partial<EpsCredentials>;
}

const EPS_DEMO_SANDBOX_CREDS: EpsCredentials = {
  merchantId: '29e86e70-0ac6-45eb-ba04-9fcb0aaed12a',
  storeId: 'd44e705f-9e3a-41de-98b1-1674631637da',
  userName: 'Epsdemo@gmail.com',
  password: 'Epsdemo258@',
  hashKey: 'FHZxyzeps56789gfhg678ygu876o=',
};

function sanitizeCompact(val?: string | null): string {
  return String(val || '')
    .replace(/[\u200B-\u200D\uFEFF\s\u00A0]+/g, '')
    .trim();
}

function sanitizePassword(val?: string | null): string {
  return String(val || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^\u00A0+|\u00A0+$/g, '')
    .trim();
}

function maskUserName(val?: string | null): string {
  const clean = sanitizeCompact(val);
  if (!clean) return '(empty)';
  const atIdx = clean.indexOf('@');
  if (atIdx > 1) {
    return `${clean.slice(0, 2)}***${clean.slice(atIdx)}`;
  }
  if (clean.length <= 3) return '***';
  return `${clean.slice(0, 2)}***${clean.slice(-1)}`;
}

interface EpsApiError extends Error {
  isEpsAuthError?: boolean;
  httpStatus?: number;
  rawEpsMessage?: string;
}

function isAuthErrorPayload(status: number, message: string): boolean {
  const msg = String(message || '').toLowerCase();
  if (status === 401 || status === 403) return true;
  return (
    msg.includes('invalid login') ||
    msg.includes('invalid credential') ||
    msg.includes('invalid user') ||
    msg.includes('invalid password') ||
    msg.includes('unauthorized') ||
    msg.includes('authentication failed') ||
    msg.includes('account locked') ||
    msg.includes('locked out') ||
    msg.includes('invalid hash') ||
    msg.includes('hash mismatch')
  );
}

function parseConfigJson(cfg: any): Record<string, any> {
  if (!cfg) return {};
  if (typeof cfg === 'string') {
    try {
      const parsed = JSON.parse(cfg);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof cfg === 'object' ? { ...cfg } : {};
}

function getVaultKey(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    throw new Error('Server encryption key unavailable: SUPABASE_SERVICE_ROLE_KEY is not configured.');
  }
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function encryptEpsVault(obj: EpsVaultData): string {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(obj || {});
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptEpsVaultDetailed(cipherStr?: string | null): { data: EpsVaultData; decryptFailed: boolean } {
  if (!cipherStr || typeof cipherStr !== 'string' || !cipherStr.startsWith('v1:')) {
    return { data: {}, decryptFailed: false };
  }
  try {
    const parts = cipherStr.split(':');
    if (parts.length !== 4) return { data: {}, decryptFailed: true };
    const [, ivHex, authTagHex, encryptedHex] = parts;
    const key = getVaultKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const encrypted = Buffer.from(encryptedHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted);
    return {
      data: parsed && typeof parsed === 'object' ? parsed : {},
      decryptFailed: false,
    };
  } catch (err) {
    console.warn('[EPS] Could not decrypt eps_vault:', (err as Error)?.message);
    return { data: {}, decryptFailed: true };
  }
}

function decryptEpsVault(cipherStr?: string | null): EpsVaultData {
  return decryptEpsVaultDetailed(cipherStr).data;
}

function hasCompleteCreds(c?: Partial<EpsCredentials> | null): c is EpsCredentials {
  if (!c) return false;
  return Boolean(
    sanitizeCompact(c.merchantId) &&
    sanitizeCompact(c.storeId) &&
    sanitizeCompact(c.userName) &&
    sanitizePassword(c.password) &&
    sanitizeCompact(c.hashKey)
  );
}

function normalizeCreds(c: Partial<EpsCredentials>): EpsCredentials {
  return {
    merchantId: sanitizeCompact(c.merchantId),
    storeId: sanitizeCompact(c.storeId),
    userName: sanitizeCompact(c.userName),
    password: sanitizePassword(c.password),
    hashKey: sanitizeCompact(c.hashKey),
  };
}

function resolveEpsCredentials(
  settings: any,
  envOverride?: 'live' | 'sandbox'
): {
  env: 'live' | 'sandbox';
  baseUrl: string;
  creds: EpsCredentials;
  source: 'vault' | 'env' | 'demo_sandbox' | 'missing';
  vaultDecryptFailed: boolean;
} {
  const providerCfg = parseConfigJson(settings?.sms_provider_config);
  const pgCfg = providerCfg.payment_gateway || {};
  const env: 'live' | 'sandbox' = envOverride === 'sandbox' || envOverride === 'live'
    ? envOverride
    : (pgCfg.eps_environment === 'sandbox' ? 'sandbox' : 'live');

  const baseUrl = env === 'sandbox' ? EPS_SANDBOX_BASE_URL : EPS_LIVE_BASE_URL;
  const { data: vault, decryptFailed: vaultDecryptFailed } = decryptEpsVaultDetailed(providerCfg.eps_vault);

  if (env === 'live') {
    const vaultLive = vault.live ? normalizeCreds(vault.live) : null;
    if (hasCompleteCreds(vaultLive)) {
      return { env, baseUrl, creds: vaultLive, source: 'vault', vaultDecryptFailed };
    }
    const envLive: EpsCredentials = normalizeCreds({
      merchantId: process.env.EPS_MERCHANT_ID,
      storeId: process.env.EPS_STORE_ID,
      userName: process.env.EPS_USERNAME,
      password: process.env.EPS_PASSWORD,
      hashKey: process.env.EPS_HASH_KEY,
    });
    if (hasCompleteCreds(envLive)) {
      return { env, baseUrl, creds: envLive, source: 'env', vaultDecryptFailed };
    }
    return { env, baseUrl, creds: envLive, source: 'missing', vaultDecryptFailed };
  }

  // Sandbox resolution
  const vaultSandbox = vault.sandbox ? normalizeCreds(vault.sandbox) : null;
  if (hasCompleteCreds(vaultSandbox)) {
    return { env, baseUrl, creds: vaultSandbox, source: 'vault', vaultDecryptFailed };
  }
  const envSandbox: EpsCredentials = normalizeCreds({
    merchantId: process.env.EPS_SANDBOX_MERCHANT_ID,
    storeId: process.env.EPS_SANDBOX_STORE_ID,
    userName: process.env.EPS_SANDBOX_USERNAME,
    password: process.env.EPS_SANDBOX_PASSWORD,
    hashKey: process.env.EPS_SANDBOX_HASH_KEY,
  });
  if (hasCompleteCreds(envSandbox)) {
    return { env, baseUrl, creds: envSandbox, source: 'env', vaultDecryptFailed };
  }
  return { env, baseUrl, creds: normalizeCreds(EPS_DEMO_SANDBOX_CREDS), source: 'demo_sandbox', vaultDecryptFailed };
}

function generateEpsHash(value: string, hashKey: string): string {
  return crypto
    .createHmac('sha512', Buffer.from(sanitizeCompact(hashKey), 'utf8'))
    .update(String(value || '').trim(), 'utf8')
    .digest('base64');
}

function resolveOrigin(req: VercelRequest): string {
  const rawProto = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  const rawHost = Array.isArray(req.headers['x-forwarded-host'])
    ? req.headers['x-forwarded-host'][0]
    : (req.headers['x-forwarded-host'] || req.headers.host);

  const host = String(rawHost || '').split(',')[0].trim();
  if (!host || !/^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) {
    return 'https://deenora.app';
  }
  const proto = rawProto
    ? String(rawProto).split(',')[0].trim().toLowerCase()
    : (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
  const safeProto = proto === 'http' ? 'http' : 'https';
  return `${safeProto}://${host}`;
}

function getClientIp(req: VercelRequest): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  const candidate = String(raw || '').split(',')[0].trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate)) {
    return candidate;
  }
  return '103.12.45.69';
}

async function getEpsToken(baseUrl: string, creds: EpsCredentials): Promise<{ token: string; expireDate?: string }> {
  const userName = sanitizeCompact(creds.userName);
  const password = sanitizePassword(creds.password);
  const hashKey = sanitizeCompact(creds.hashKey);

  const res = await fetch(`${baseUrl}/v1/Auth/GetToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hash': generateEpsHash(userName, hashKey),
    },
    body: JSON.stringify({ userName, password }),
    signal: AbortSignal.timeout(15000),
  });

  const rawText = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`EPS Auth returned non-JSON (${res.status}): ${rawText.slice(0, 180)}`);
  }

  const token = data?.token || data?.Token;
  if (!res.ok || !token) {
    const epsMessage = String(
      data?.errorMessage ||
      data?.ErrorMessage ||
      data?.message ||
      data?.Message ||
      `EPS authentication failed (HTTP ${res.status})`
    ).trim();
    const err = new Error(epsMessage) as EpsApiError;
    err.httpStatus = res.status;
    err.rawEpsMessage = epsMessage;
    err.isEpsAuthError = isAuthErrorPayload(res.status, epsMessage);
    throw err;
  }

  return { token: String(token), expireDate: data?.expireDate || data?.ExpireDate };
}

async function checkEpsTransactionStatus(
  baseUrl: string,
  creds: EpsCredentials,
  merchantTransactionId: string
): Promise<any> {
  const { token } = await getEpsToken(baseUrl, creds);
  const cleanTrxId = String(merchantTransactionId).trim();
  const hash = generateEpsHash(cleanTrxId, creds.hashKey);

  const url = `${baseUrl}/v1/EPSEngine/CheckMerchantTransactionStatus?merchantTransactionId=${encodeURIComponent(cleanTrxId)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'x-hash': hash,
    },
    signal: AbortSignal.timeout(15000),
  });

  const rawText = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`EPS status check returned non-JSON (${res.status}): ${rawText.slice(0, 180)}`);
  }

  if (!res.ok) {
    throw new Error(data?.ErrorMessage || data?.errorMessage || `EPS status check failed (HTTP ${res.status})`);
  }
  return data;
}

async function computeSmsRate(supabase: any, institution: any, settings: any): Promise<number> {
  const providerConfig = parseConfigJson(settings?.sms_provider_config);
  const defaultType = providerConfig.default_type || 'non_masking';

  let instReveClientId = String(institution?.reve_client_id || '').trim();
  let instSmsTypeRaw = institution?.sms_type;
  const instCfg = parseConfigJson(institution?.config_json);

  if (!instReveClientId && instCfg.parent_institution_id) {
    const { data: parentInst } = await supabase
      .from('institutions')
      .select('reve_client_id, sms_type')
      .eq('id', instCfg.parent_institution_id)
      .maybeSingle();
    if (parentInst) {
      instReveClientId = String(parentInst.reve_client_id || '').trim();
      instSmsTypeRaw = instSmsTypeRaw || parentInst.sms_type;
    }
  }

  const isMaskingAccount = Boolean(instReveClientId);
  const instSmsType = isMaskingAccount ? 'masking' : (instSmsTypeRaw || defaultType);

  let smsRate = 0;
  if (instSmsType === 'masking' && providerConfig.masking_rate) {
    smsRate = Number(providerConfig.masking_rate);
  } else if (instSmsType === 'non_masking' && providerConfig.non_masking_rate) {
    smsRate = Number(providerConfig.non_masking_rate);
  }

  if (!smsRate || smsRate <= 0) {
    smsRate = Number(institution?.sms_rate);
    if (!smsRate || smsRate <= 0) {
      smsRate = Number(settings?.sms_rate || 0.55);
    }
  }
  return smsRate;
}

const TERMINAL_EPS_FAILURE_STATUSES = new Set([
  'failed',
  'fail',
  'rejected',
  'declined',
  'expired',
]);

const NON_TERMINAL_EPS_STATUSES = new Set([
  'pending',
  'processing',
  'initiated',
  'in_progress',
  'inprogress',
  'created',
]);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function approveDeenoraTransaction(
  supabase: any,
  pendingTrx: any,
  epsVerification: any
): Promise<{ alreadyApproved?: boolean; transaction?: any; message?: string }> {
  // Re-fetch right before claiming approval
  const { data: latestTrx, error: latestErr } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', pendingTrx.id)
    .maybeSingle();

  if (latestErr || !latestTrx) {
    throw new Error('Transaction not found during approval.');
  }

  const previousStatus = String(latestTrx.status || 'pending').toLowerCase();
  if (previousStatus === 'approved') {
    return { alreadyApproved: true, transaction: latestTrx };
  }
  if (previousStatus !== 'pending' && previousStatus !== 'rejected') {
    throw new Error(`Transaction in '${previousStatus}' state cannot be approved.`);
  }

  const instId = latestTrx.institution_id;
  const trxModule = latestTrx.module;
  const amountNum = Number(latestTrx.amount || 0);
  const existingMeta = parseConfigJson(latestTrx.metadata);
  const epsTrxId = epsVerification?.EpsTransactionId || epsVerification?.epsTransactionId || latestTrx.transaction_id;
  const epsMerchantTrxId = epsVerification?.MerchantTransactionId || existingMeta.merchant_transaction_id || latestTrx.transaction_id;
  const financialEntity = epsVerification?.FinancialEntity || epsVerification?.financialEntity || 'Online';

  const [{ data: institution, error: instErr }, { data: settings }] = await Promise.all([
    supabase.from('institutions').select('*').eq('id', instId).single(),
    supabase.from('system_settings').select('*').eq('id', SYSTEM_SETTINGS_ID).maybeSingle(),
  ]);

  if (instErr || !institution) {
    throw new Error('Institution not found for transaction approval.');
  }

  const nowIso = new Date().toISOString();
  const baseDesc = latestTrx.description || 'EPS Online Payment';
  const updatedDescription = baseDesc.includes('Paid via EPS')
    ? baseDesc
    : `${baseDesc} (Paid via EPS - ${financialEntity})`;

  const nextMeta: Record<string, any> = {
    ...existingMeta,
    payment_method: 'eps',
    payment_gateway: 'eps',
    eps_transaction_id: epsTrxId,
    eps_merchant_trx_id: epsMerchantTrxId,
    financial_entity: financialEntity,
  };

  let updateFields: Record<string, any> = {
    status: 'approved',
    approved_at: nowIso,
    transaction_id: String(epsTrxId || latestTrx.transaction_id),
    description: updatedDescription,
    metadata: nextMeta,
  };

  let institutionUpdate: Record<string, any> = {};
  let syncRootId = instId;
  let resultMessage = 'Payment approved successfully.';
  let smsToCredit = 0;

  if (trxModule === 'sms') {
    const smsRate = await computeSmsRate(supabase, institution, settings);
    smsToCredit = Math.ceil(amountNum / smsRate);
    const currentSmsBal = Number(institution.sms_balance || 0);
    const newSmsBal = currentSmsBal + smsToCredit;

    updateFields.sms_count = smsToCredit;
    nextMeta.sms_balance_before = currentSmsBal;
    nextMeta.sms_balance_after = newSmsBal;
    institutionUpdate.sms_balance = newSmsBal;
    resultMessage = `SMS recharge approved: ${smsToCredit} SMS credited.`;
  } else if (trxModule === 'voice') {
    const currentBal = Number(institution.balance || 0);
    const newBal = currentBal + amountNum;

    nextMeta.balance_before = currentBal;
    nextMeta.balance_after = newBal;
    institutionUpdate.balance = newBal;
    resultMessage = `Voice balance recharge approved: ৳${amountNum} credited.`;
  } else if (trxModule === 'subscription') {
    const instCfg = parseConfigJson(institution.config_json);
    const rootId = instCfg.parent_institution_id || instId;
    syncRootId = rootId;

    let targetRootConfig = { ...instCfg };
    let existingRootSubEnd: string | null = institution.subscription_end || null;
    if (rootId !== instId) {
      const { data: rootData } = await supabase
        .from('institutions')
        .select('*')
        .eq('id', rootId)
        .maybeSingle();
      if (rootData) {
        targetRootConfig = parseConfigJson(rootData.config_json);
        existingRootSubEnd = rootData.subscription_end || null;
      }
    }

    delete targetRootConfig.auto_deactivated_month;
    delete targetRootConfig.auto_deactivated_at;

    const months = Array.isArray(existingMeta.months) ? existingMeta.months : [];
    if (months.length > 0) {
      const currentPaidMonths = Array.isArray(targetRootConfig.paid_months) ? targetRootConfig.paid_months : [];
      const updatedPaidMonths = Array.from(new Set([...currentPaidMonths, ...months])).sort();
      const lastMonthStr = updatedPaidMonths[updatedPaidMonths.length - 1];
      const [year, month] = String(lastMonthStr).split('-').map(Number);
      const lastDay = new Date(year, month, 0);

      institutionUpdate.config_json = {
        ...targetRootConfig,
        paid_months: updatedPaidMonths,
        package_name: existingMeta.package_name || targetRootConfig.package_name,
        package_rate: existingMeta.package_rate || targetRootConfig.package_rate,
        subscription_type: existingMeta.subscription_type || targetRootConfig.subscription_type,
      };
      if (!isNaN(lastDay.getTime())) {
        const existingMs = existingRootSubEnd ? new Date(existingRootSubEnd).getTime() : NaN;
        if (Number.isNaN(existingMs) || lastDay.getTime() > existingMs) {
          institutionUpdate.subscription_end = lastDay.toISOString();
        }
      }
      institutionUpdate.status = 'active';
      institutionUpdate.is_active = true;
      resultMessage = `Subscription approved until ${lastMonthStr}.`;
    } else {
      institutionUpdate.config_json = targetRootConfig;
      institutionUpdate.status = 'active';
      institutionUpdate.is_active = true;
      resultMessage = 'Subscription activated.';
    }
  }

  // Atomic conditional claim: only transition from 'pending' or 'rejected' -> 'approved' once
  const { data: claimedRows, error: claimErr } = await supabase
    .from('transactions')
    .update(updateFields)
    .eq('id', latestTrx.id)
    .in('status', ['pending', 'rejected'])
    .select();

  if (claimErr) {
    throw claimErr;
  }

  if (!claimedRows || claimedRows.length === 0) {
    const { data: recheck } = await supabase.from('transactions').select('*').eq('id', latestTrx.id).maybeSingle();
    if (recheck && String(recheck.status).toLowerCase() === 'approved') {
      return { alreadyApproved: true, transaction: recheck };
    }
    throw new Error('Transaction could not be transitioned to approved state.');
  }

  const approvedTrx = claimedRows[0];

  // Credit institution
  if (Object.keys(institutionUpdate).length > 0) {
    const { error: updateInstErr } = await supabase
      .from('institutions')
      .update(institutionUpdate)
      .eq('id', syncRootId);

    if (updateInstErr) {
      // Rollback transaction status to previous state if credit failed
      await supabase
        .from('transactions')
        .update({
          status: previousStatus === 'rejected' ? 'rejected' : 'pending',
          approved_at: null,
        })
        .eq('id', latestTrx.id);
      throw updateInstErr;
    }

    // Decrement admin_sms_stock if SMS module
    if (trxModule === 'sms' && smsToCredit > 0) {
      try {
        const { data: stockData, error: stockErr } = await supabase
          .from('admin_sms_stock')
          .select('*')
          .limit(1)
          .maybeSingle();
        if (!stockErr && stockData && stockData.id) {
          const currentStock = Number(stockData.remaining_sms || 0);
          await supabase
            .from('admin_sms_stock')
            .update({
              remaining_sms: Math.max(0, currentStock - smsToCredit),
              last_updated: new Date().toISOString(),
            })
            .eq('id', stockData.id);
        }
      } catch (stockEx) {
        console.warn('[EPS] Non-fatal admin_sms_stock update error:', stockEx);
      }
    }

    // Sync child branches when subscription is paid
    if (trxModule === 'subscription') {
      try {
        const { data: childBranches } = await supabase
          .from('institutions')
          .select('id, is_active, status, subscription_end, config_json')
          .filter('config_json->>parent_institution_id', 'eq', syncRootId);

        if (childBranches && childBranches.length > 0) {
          const parentCfg = parseConfigJson(institutionUpdate.config_json);
          for (const branch of childBranches) {
            const bCfg = parseConfigJson(branch.config_json);
            delete bCfg.auto_deactivated_month;
            delete bCfg.auto_deactivated_at;
            const isManuallyRestricted = bCfg.branch_manually_disabled === true || branch.status === 'suspended';
            const nextBranchCfg = {
              ...bCfg,
              ...(parentCfg.paid_months ? { paid_months: parentCfg.paid_months } : {}),
              ...(parentCfg.package_name ? { package_name: parentCfg.package_name } : {}),
              ...(parentCfg.package_rate ? { package_rate: parentCfg.package_rate } : {}),
              ...(parentCfg.subscription_type ? { subscription_type: parentCfg.subscription_type } : {}),
            };
            const branchEndMs = branch.subscription_end ? new Date(branch.subscription_end).getTime() : NaN;
            const newEndMs = institutionUpdate.subscription_end ? new Date(institutionUpdate.subscription_end).getTime() : NaN;
            const shouldUpdateBranchEnd =
              Boolean(institutionUpdate.subscription_end) &&
              (Number.isNaN(branchEndMs) || (!Number.isNaN(newEndMs) && newEndMs > branchEndMs));

            const branchUpdate: Record<string, any> = {
              config_json: nextBranchCfg,
              ...(shouldUpdateBranchEnd ? { subscription_end: institutionUpdate.subscription_end } : {}),
            };
            if (!isManuallyRestricted) {
              branchUpdate.is_active = true;
              branchUpdate.status = 'active';
            }
            await supabase.from('institutions').update(branchUpdate).eq('id', branch.id);
          }
        }
      } catch (branchSyncErr) {
        console.warn('[EPS] Non-fatal child branch sync error:', branchSyncErr);
      }
    }
  }

  // Auto-cancel older pending transactions for the same institution + module
  if (instId && trxModule) {
    try {
      await supabase
        .from('transactions')
        .update({
          status: 'cancelled',
          description: 'Cancelled automatically because another transaction was approved.',
        })
        .eq('institution_id', instId)
        .eq('module', trxModule)
        .eq('status', 'pending')
        .neq('id', latestTrx.id);
    } catch (cancelErr) {
      console.warn('[EPS] Non-fatal error cancelling duplicate pending transactions:', cancelErr);
    }
  }

  // Notify Super Admin & payment-permitted Managers in real time (only after fresh atomic approval + credit)
  try {
    const instConfig = parseConfigJson(institution?.config_json);
    await notifySuperAdminEpsPayment({
      institutionId: instId,
      institutionName: institution?.name || null,
      instituteCode: institution?.institute_code || instConfig?.institute_code || null,
      module: trxModule,
      amount: amountNum,
      smsCount: trxModule === 'sms' ? smsToCredit : undefined,
      transactionId: String(epsTrxId || latestTrx.transaction_id || latestTrx.id),
    });
  } catch (pushErr) {
    console.warn('[EPS] Super admin push notification skipped:', pushErr);
  }

  return { alreadyApproved: false, transaction: approvedTrx, message: resultMessage };
}

async function authenticateRequest(req: VercelRequest, supabase: any) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return { error: 'Unauthorized: Missing bearer token', status: 401 };
  }
  const { data: { user }, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !user) {
    return { error: 'Unauthorized: Invalid session token', status: 401 };
  }
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, institution_id')
    .eq('id', user.id)
    .maybeSingle();

  return { user, profile };
}

async function userHasInstitutionAccess(supabase: any, profile: any, targetInstitutionId: string): Promise<boolean> {
  if (!profile) return false;
  if (profile.role === 'super_admin') return true;
  if (profile.institution_id === targetInstitutionId) return true;

  // Allow access across parent/child branches belonging to the same root institution
  const [{ data: targetInst }, { data: profileInst }] = await Promise.all([
    supabase.from('institutions').select('id, config_json').eq('id', targetInstitutionId).maybeSingle(),
    profile.institution_id
      ? supabase.from('institutions').select('id, config_json').eq('id', profile.institution_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const targetCfg = parseConfigJson(targetInst?.config_json);
  const profileCfg = parseConfigJson(profileInst?.config_json);
  const targetRoot = targetCfg.parent_institution_id || targetInstitutionId;
  const profileRoot = profileCfg.parent_institution_id || profile.institution_id;

  return Boolean(profileRoot && targetRoot && profileRoot === targetRoot);
}

function sendRedirect(res: VercelResponse, location: string) {
  res.setHeader('Location', location);
  res.status(302).send('');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ success: false, error: 'Database client unavailable' });
  }

  const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
  const action = String(req.query.action || body.action || '').split(/[?&]/)[0].trim();

  try {
    // =========================================================================
    // 1. CALLBACK (GET or POST from EPS Browser Redirect — No Auth Header)
    // =========================================================================
    if (action === 'callback') {
      const origin = resolveOrigin(req);
      const rawTrxId = String(req.query.trxId || body.valueA || '').split(/[?&]/)[0].trim();
      const rawOutcome = String(req.query.outcome || '').split(/[?&]/)[0].trim().toLowerCase();
      const queryMerchantTrxId = String(
        req.query.MerchantTransactionId ||
        req.query.merchantTransactionId ||
        body.MerchantTransactionId ||
        body.merchantTransactionId ||
        ''
      ).split(/[?&]/)[0].trim();

      let trx: any = null;
      if (rawTrxId && /^[0-9a-fA-F-]{36}$/.test(rawTrxId)) {
        const { data } = await supabase.from('transactions').select('*').eq('id', rawTrxId).maybeSingle();
        trx = data;
      }
      const safeMerchantTrxId = /^[a-zA-Z0-9_-]{3,80}$/.test(queryMerchantTrxId) ? queryMerchantTrxId : '';
      if (!trx && safeMerchantTrxId) {
        const { data } = await supabase
          .from('transactions')
          .select('*')
          .or(`transaction_id.eq.${safeMerchantTrxId},metadata->>merchant_transaction_id.eq.${safeMerchantTrxId}`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        trx = data;
      }

      if (!trx) {
        return sendRedirect(res, `${origin}/?eps_result=failed&module=sms`);
      }

      const trxModule = encodeURIComponent(trx.module || 'sms');
      const trxMeta = parseConfigJson(trx.metadata);
      const merchantTransactionId = String(trxMeta.merchant_transaction_id || trx.transaction_id || '').trim();
      const trxEnv: 'live' | 'sandbox' = trxMeta.eps_environment === 'sandbox' ? 'sandbox' : 'live';

      // If already approved, redirect straight to success
      if (String(trx.status).toLowerCase() === 'approved') {
        return sendRedirect(res, `${origin}/?eps_result=success&trx_id=${encodeURIComponent(trx.id)}&module=${trxModule}`);
      }

      // Fetch system settings and verify server-to-server with EPS
      const { data: settings } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', SYSTEM_SETTINGS_ID)
        .maybeSingle();

      const resolved = resolveEpsCredentials(settings, trxEnv);
      let verification: any = null;
      let verifyError = '';

      if (resolved.source !== 'missing' && merchantTransactionId) {
        try {
          verification = await checkEpsTransactionStatus(resolved.baseUrl, resolved.creds, merchantTransactionId);
        } catch (err: any) {
          console.warn('[EPS Callback] Status check attempt 1 failed, retrying once:', err?.message);
          await delay(1200);
          try {
            verification = await checkEpsTransactionStatus(resolved.baseUrl, resolved.creds, merchantTransactionId);
          } catch (retryErr: any) {
            verifyError = retryErr?.message || err?.message || 'Verification error';
            console.error('[EPS Callback] Status check error after retry:', verifyError);
          }
        }
      }

      const epsStatus = String(verification?.Status || verification?.status || '').trim().toLowerCase();
      const verifiedAmount = Math.round(parseFloat(String(verification?.TotalAmount ?? verification?.totalAmount ?? '0')));
      const expectedAmount = Math.round(Number(trx.amount || 0));

      if (epsStatus === 'success' && verifiedAmount >= expectedAmount && expectedAmount > 0) {
        await approveDeenoraTransaction(supabase, trx, verification);
        return sendRedirect(res, `${origin}/?eps_result=success&trx_id=${encodeURIComponent(trx.id)}&module=${trxModule}`);
      }

      if (rawOutcome === 'cancel' || epsStatus === 'cancel' || epsStatus === 'cancelled') {
        if (String(trx.status).toLowerCase() === 'pending') {
          await supabase
            .from('transactions')
            .update({
              status: 'cancelled',
              description: `${trx.description || 'EPS Payment'} (Cancelled by user)`,
            })
            .eq('id', trx.id)
            .eq('status', 'pending');
        }
        return sendRedirect(res, `${origin}/?eps_result=cancelled&trx_id=${encodeURIComponent(trx.id)}&module=${trxModule}`);
      }

      const isNonTerminalStatus = NON_TERMINAL_EPS_STATUSES.has(epsStatus);
      const isTerminalFailure = TERMINAL_EPS_FAILURE_STATUSES.has(epsStatus);
      const isAmountMismatchOnSuccess = epsStatus === 'success' && (verifiedAmount < expectedAmount || expectedAmount <= 0);

      // Keep transaction pending on network/timeout errors or non-terminal/processing EPS states
      if (verifyError || isNonTerminalStatus || (!isTerminalFailure && !isAmountMismatchOnSuccess && rawOutcome !== 'fail')) {
        return sendRedirect(res, `${origin}/?eps_result=pending&trx_id=${encodeURIComponent(trx.id)}&module=${trxModule}`);
      }

      // Only transition pending -> rejected on explicit terminal failure or fail outcome without pending/processing status
      const errReason = isAmountMismatchOnSuccess
        ? `Amount mismatch (verified ${verifiedAmount}, expected ${expectedAmount})`
        : (verification?.ErrorMessage || verification?.errorMessage || (epsStatus ? `EPS status: ${epsStatus}` : 'EPS payment not completed'));
      if (String(trx.status).toLowerCase() === 'pending') {
        await supabase
          .from('transactions')
          .update({
            status: 'rejected',
            description: `${trx.description || 'EPS Payment'} (Failed: ${errReason})`,
          })
          .eq('id', trx.id)
          .eq('status', 'pending');
      }
      return sendRedirect(res, `${origin}/?eps_result=failed&trx_id=${encodeURIComponent(trx.id)}&module=${trxModule}`);
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    // All POST actions require a valid authenticated Supabase user
    const auth = await authenticateRequest(req, supabase);
    if ('error' in auth) {
      return res.status(auth.status).json({ success: false, error: auth.error });
    }
    const { user, profile } = auth;

    // =========================================================================
    // 2. INITIALIZE PAYMENT (Authenticated Institution User)
    // =========================================================================
    if (action === 'initialize') {
      const { institution_id, module: reqModule, amount, metadata = {} } = body;
      const validModules = ['sms', 'voice', 'subscription'];
      if (!institution_id || !validModules.includes(reqModule)) {
        return res.status(400).json({ success: false, error: 'Invalid institution_id or payment module.' });
      }

      const canAccess = await userHasInstitutionAccess(supabase, profile, institution_id);
      if (!canAccess) {
        return res.status(403).json({ success: false, error: 'Forbidden: Unauthorized institution access.' });
      }

      const [{ data: settings }, { data: institution, error: instErr }] = await Promise.all([
        supabase.from('system_settings').select('*').eq('id', SYSTEM_SETTINGS_ID).maybeSingle(),
        supabase.from('institutions').select('*').eq('id', institution_id).single(),
      ]);

      if (instErr || !institution) {
        return res.status(404).json({ success: false, error: 'Institution not found.' });
      }

      const providerCfg = parseConfigJson(settings?.sms_provider_config);
      const pgCfg = providerCfg.payment_gateway || {};
      if (pgCfg.active_mode !== 'eps_api' && pgCfg.eps_enabled !== true) {
        return res.status(400).json({
          success: false,
          error: 'EPS অনলাইন পেমেন্ট বর্তমানে নিষ্ক্রিয় রয়েছে।',
        });
      }

      const resolved = resolveEpsCredentials(settings);
      if (resolved.source === 'missing') {
        return res.status(400).json({
          success: false,
          error: 'EPS পেমেন্ট গেটওয়ে কনফিগার করা নেই। সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।',
        });
      }

      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ success: false, error: 'সঠিক টাকার পরিমাণ দিন।' });
      }
      const minAmount = resolved.env === 'sandbox' ? 10 : 50;
      if (reqModule !== 'subscription' && parsedAmount < minAmount) {
        return res.status(400).json({
          success: false,
          error: `সর্বনিম্ন রিচার্জ ${minAmount} টাকা।`,
        });
      }

      let smsCount: number | null = null;
      if (reqModule === 'sms') {
        const smsRate = await computeSmsRate(supabase, institution, settings);
        smsCount = Math.ceil(parsedAmount / smsRate);
      }

      const timestamp = Date.now();
      const rand4 = Math.floor(1000 + Math.random() * 9000);
      const merchantTransactionId = `DNR${timestamp}${rand4}`;
      const customerOrderId = `ORD${timestamp}${rand4}`;

      const productName =
        reqModule === 'sms'
          ? 'Deenora SMS Recharge'
          : reqModule === 'voice'
            ? 'Deenora Voice Recharge'
            : 'Deenora Subscription';

      const customerPhone = String(institution.phone || user.phone || '01700000000').replace(/[^\d+]/g, '') || '01700000000';
      const customerEmail = String(institution.contact_email || institution.email || user.email || 'billing@deenora.app').trim();
      const customerName = String(institution.name || 'Deenora Institution').trim().slice(0, 80);
      const customerAddress = String(institution.address || 'Dhaka, Bangladesh').trim().slice(0, 120);

      // Authenticate with EPS BEFORE creating a pending transaction row so failed
      // gateway auth (e.g. "Invalid login attempt") never pollutes recharge history.
      let epsToken: string;
      try {
        const tokenData = await getEpsToken(resolved.baseUrl, resolved.creds);
        epsToken = tokenData.token;
      } catch (authErr: any) {
        const rawMsg = String(authErr?.rawEpsMessage || authErr?.message || 'EPS authentication failed');
        console.error('[EPS Initialize Auth Failed]', {
          env: resolved.env,
          source: resolved.source,
          vaultDecryptFailed: resolved.vaultDecryptFailed,
          userName: maskUserName(resolved.creds.userName),
          httpStatus: authErr?.httpStatus,
          error: rawMsg,
        });
        if (authErr?.isEpsAuthError) {
          return res.status(502).json({
            success: false,
            code: 'EPS_GATEWAY_AUTH_FAILED',
            error:
              'অনলাইন পেমেন্ট গেটওয়ে (EPS) এই মুহূর্তে অথেন্টিকেশন সমস্যার কারণে সাময়িকভাবে বন্ধ আছে। আপনার Deenora অ্যাকাউন্ট লগইন ঠিক আছে—অনুগ্রহ করে সাপোর্ট/অ্যাডমিনের সাথে যোগাযোগ করুন অথবা কিছুক্ষণ পর আবার চেষ্টা করুন।',
          });
        }
        return res.status(502).json({
          success: false,
          code: 'EPS_GATEWAY_UNAVAILABLE',
          error: rawMsg || 'EPS পেমেন্ট গেটওয়েতে সংযোগ করা যায়নি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
        });
      }

      const { data: insertedTrx, error: insertErr } = await supabase
        .from('transactions')
        .insert({
          institution_id,
          amount: parsedAmount,
          transaction_id: merchantTransactionId,
          status: 'pending',
          type: 'credit',
          module: reqModule,
          sms_count: smsCount,
          sender_phone: customerPhone || 'EPS Online',
          description:
            reqModule === 'subscription'
              ? 'Subscription Payment via EPS'
              : `${reqModule.toUpperCase()} Recharge via EPS`,
          metadata: {
            ...(metadata && typeof metadata === 'object' ? metadata : {}),
            payment_method: 'eps',
            payment_gateway: 'eps',
            eps_environment: resolved.env,
            merchant_transaction_id: merchantTransactionId,
            requested_amount: parsedAmount,
          },
        })
        .select()
        .single();

      if (insertErr || !insertedTrx) {
        return res.status(500).json({ success: false, error: insertErr?.message || 'Failed to create pending transaction.' });
      }

      const origin = resolveOrigin(req);
      const dbTrxId = insertedTrx.id;

      try {
        const token = epsToken;
        const initHash = generateEpsHash(merchantTransactionId, resolved.creds.hashKey);

        const initPayload = {
          merchantId: resolved.creds.merchantId,
          storeId: resolved.creds.storeId,
          CustomerOrderId: customerOrderId,
          merchantTransactionId,
          transactionTypeId: 1,
          financialEntityId: 0,
          transitionStatusId: 0,
          totalAmount: parsedAmount,
          ipAddress: getClientIp(req),
          version: '1',
          successUrl: `${origin}/api/eps-callback/success/${dbTrxId}`,
          failUrl: `${origin}/api/eps-callback/fail/${dbTrxId}`,
          cancelUrl: `${origin}/api/eps-callback/cancel/${dbTrxId}`,
          customerName,
          customerEmail,
          customerAddress,
          customerAddress2: 'Bangladesh',
          customerCity: 'Dhaka',
          customerState: 'Dhaka',
          customerPostcode: '1200',
          customerCountry: 'BD',
          customerPhone,
          shipmentName: customerName,
          shipmentAddress: customerAddress,
          shipmentAddress2: 'Bangladesh',
          shipmentCity: 'Dhaka',
          shipmentState: 'Dhaka',
          shipmentPostcode: '1200',
          shipmentCountry: 'BD',
          valueA: String(dbTrxId),
          valueB: String(institution_id),
          valueC: String(reqModule),
          valueD: '',
          shippingMethod: 'NO',
          noOfItem: '1',
          productName,
          productProfile: 'general',
          productCategory: 'Education SaaS',
          ProductList: [
            {
              ProductName: productName,
              NoOfItem: '1',
              ProductProfile: 'general',
              ProductCategory: 'Education SaaS',
              ProductPrice: String(parsedAmount),
            },
          ],
        };

        const initRes = await fetch(`${resolved.baseUrl}/v1/EPSEngine/InitializeEPS`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'x-hash': initHash,
          },
          body: JSON.stringify(initPayload),
          signal: AbortSignal.timeout(15000),
        });

        const rawInitText = await initRes.text();
        let initData: any = null;
        try {
          initData = JSON.parse(rawInitText);
        } catch {
          throw new Error(`EPS Initialize returned non-JSON (${initRes.status}): ${rawInitText.slice(0, 180)}`);
        }

        const rawRedirect = String(initData?.RedirectURL || initData?.redirectUrl || '').replace(/\s+/g, '');
        const epsSessionId = initData?.TransactionId || initData?.transactionId || '';

        if (!initRes.ok || !rawRedirect || !rawRedirect.startsWith('https://')) {
          throw new Error(initData?.ErrorMessage || initData?.errorMessage || 'EPS payment session initialization failed.');
        }

        await supabase
          .from('transactions')
          .update({
            metadata: {
              ...parseConfigJson(insertedTrx.metadata),
              eps_session_id: epsSessionId,
            },
          })
          .eq('id', dbTrxId);

        return res.status(200).json({
          success: true,
          redirectUrl: rawRedirect,
          trxId: dbTrxId,
          merchantTransactionId,
        });
      } catch (initErr: any) {
        await supabase
          .from('transactions')
          .update({
            status: 'rejected',
            description: `${insertedTrx.description} (Init Failed: ${initErr?.message || 'Error'})`,
          })
          .eq('id', dbTrxId);

        return res.status(400).json({
          success: false,
          error: initErr?.message || 'EPS পেমেন্ট শুরু করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
        });
      }
    }

    // =========================================================================
    // 3. VERIFY TRANSACTION (Authenticated Client Reconciliation)
    // =========================================================================
    if (action === 'verify') {
      const trxId = String(body.trx_id || '').trim();
      if (!trxId) {
        return res.status(400).json({ success: false, error: 'trx_id is required' });
      }

      const { data: trx, error: trxErr } = await supabase
        .from('transactions')
        .select('*')
        .eq('id', trxId)
        .maybeSingle();

      if (trxErr || !trx) {
        return res.status(404).json({ success: false, error: 'Transaction not found' });
      }

      const canAccess = await userHasInstitutionAccess(supabase, profile, trx.institution_id);
      if (!canAccess) {
        return res.status(403).json({ success: false, error: 'Forbidden' });
      }

      const currentStatus = String(trx.status || 'pending').toLowerCase();
      if (currentStatus === 'approved') {
        return res.status(200).json({ success: true, status: 'approved', transaction: trx });
      }

      const trxMeta = parseConfigJson(trx.metadata);
      const isEpsTransaction =
        trxMeta.payment_gateway === 'eps' || Boolean(trxMeta.merchant_transaction_id);

      if (currentStatus === 'pending' || (currentStatus === 'rejected' && isEpsTransaction)) {
        const merchantTransactionId = String(trxMeta.merchant_transaction_id || trx.transaction_id || '').trim();
        const trxEnv: 'live' | 'sandbox' = trxMeta.eps_environment === 'sandbox' ? 'sandbox' : 'live';

        const { data: settings } = await supabase
          .from('system_settings')
          .select('*')
          .eq('id', SYSTEM_SETTINGS_ID)
          .maybeSingle();

        const resolved = resolveEpsCredentials(settings, trxEnv);
        if (resolved.source !== 'missing' && merchantTransactionId) {
          try {
            const verification = await checkEpsTransactionStatus(resolved.baseUrl, resolved.creds, merchantTransactionId);
            const epsStatus = String(verification?.Status || verification?.status || '').trim().toLowerCase();
            const verifiedAmount = Math.round(parseFloat(String(verification?.TotalAmount ?? verification?.totalAmount ?? '0')));
            const expectedAmount = Math.round(Number(trx.amount || 0));

            if (epsStatus === 'success' && verifiedAmount >= expectedAmount && expectedAmount > 0) {
              const result = await approveDeenoraTransaction(supabase, trx, verification);
              return res.status(200).json({
                success: true,
                status: 'approved',
                transaction: result.transaction || trx,
              });
            }

            if (epsStatus === 'cancel' || epsStatus === 'cancelled') {
              const { data: updated } = await supabase
                .from('transactions')
                .update({ status: 'cancelled' })
                .eq('id', trx.id)
                .in('status', ['pending', 'rejected'])
                .select()
                .maybeSingle();
              return res.status(200).json({
                success: true,
                status: 'cancelled',
                transaction: updated || { ...trx, status: 'cancelled' },
              });
            }

            if (TERMINAL_EPS_FAILURE_STATUSES.has(epsStatus)) {
              if (currentStatus === 'pending') {
                const errReason = verification?.ErrorMessage || verification?.errorMessage || `EPS status: ${epsStatus}`;
                const { data: updated } = await supabase
                  .from('transactions')
                  .update({
                    status: 'rejected',
                    description: `${trx.description || 'EPS Payment'} (Failed: ${errReason})`,
                  })
                  .eq('id', trx.id)
                  .eq('status', 'pending')
                  .select()
                  .maybeSingle();
                return res.status(200).json({
                  success: true,
                  status: 'rejected',
                  transaction: updated || { ...trx, status: 'rejected' },
                });
              }
              return res.status(200).json({
                success: true,
                status: 'rejected',
                transaction: trx,
              });
            }

            if (NON_TERMINAL_EPS_STATUSES.has(epsStatus)) {
              return res.status(200).json({
                success: true,
                status: currentStatus === 'rejected' ? 'pending' : currentStatus,
                transaction: trx,
              });
            }
          } catch (err: any) {
            console.warn('[EPS Verify] Server-to-server check notice:', err?.message);
          }
        }
      }

      return res.status(200).json({
        success: true,
        status: currentStatus,
        transaction: trx,
      });
    }

    // =========================================================================
    // SUPER ADMIN ONLY ENDPOINTS
    // =========================================================================
    if (profile?.role !== 'super_admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Super Admin access required.' });
    }

    // 4. GET ADMIN CONFIG
    if (action === 'get_admin_config') {
      const { data: settings } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', SYSTEM_SETTINGS_ID)
        .maybeSingle();

      const providerCfg = parseConfigJson(settings?.sms_provider_config);
      const pgCfg = providerCfg.payment_gateway || {
        active_mode: 'semi_auto',
        eps_enabled: false,
        semi_auto_enabled: true,
        eps_environment: 'live',
        eps_configured: false,
        show_footer_banner: true,
      };
      const { data: vault, decryptFailed: vaultDecryptFailed } = decryptEpsVaultDetailed(providerCfg.eps_vault);

      const envLiveReady = Boolean(
        sanitizeCompact(process.env.EPS_MERCHANT_ID) &&
        sanitizeCompact(process.env.EPS_STORE_ID) &&
        sanitizeCompact(process.env.EPS_USERNAME) &&
        sanitizePassword(process.env.EPS_PASSWORD) &&
        sanitizeCompact(process.env.EPS_HASH_KEY)
      );
      const envSandboxReady = Boolean(
        sanitizeCompact(process.env.EPS_SANDBOX_MERCHANT_ID) &&
        sanitizeCompact(process.env.EPS_SANDBOX_STORE_ID) &&
        sanitizeCompact(process.env.EPS_SANDBOX_USERNAME) &&
        sanitizePassword(process.env.EPS_SANDBOX_PASSWORD) &&
        sanitizeCompact(process.env.EPS_SANDBOX_HASH_KEY)
      );

      const vaultLiveReady = hasCompleteCreds(vault.live);
      const vaultSandboxReady = hasCompleteCreds(vault.sandbox);

      return res.status(200).json({
        success: true,
        vaultDecryptFailed,
        payment_gateway: {
          active_mode: pgCfg.active_mode === 'eps_api' ? 'eps_api' : 'semi_auto',
          eps_enabled: pgCfg.active_mode === 'eps_api',
          semi_auto_enabled: pgCfg.active_mode !== 'eps_api',
          eps_environment: pgCfg.eps_environment === 'sandbox' ? 'sandbox' : 'live',
          eps_configured: pgCfg.eps_environment === 'sandbox' ? true : (vaultLiveReady || envLiveReady),
          show_footer_banner: pgCfg.show_footer_banner !== false,
        },
        credentials: {
          live: {
            merchantId: sanitizeCompact(vault.live?.merchantId),
            storeId: sanitizeCompact(vault.live?.storeId),
            userName: sanitizeCompact(vault.live?.userName),
            hasPassword: Boolean(sanitizePassword(vault.live?.password)),
            hasHashKey: Boolean(sanitizeCompact(vault.live?.hashKey)),
            vaultReady: vaultLiveReady,
            usingEnvVars: !vaultLiveReady && envLiveReady,
          },
          sandbox: {
            merchantId: sanitizeCompact(vault.sandbox?.merchantId),
            storeId: sanitizeCompact(vault.sandbox?.storeId),
            userName: sanitizeCompact(vault.sandbox?.userName),
            hasPassword: Boolean(sanitizePassword(vault.sandbox?.password)),
            hasHashKey: Boolean(sanitizeCompact(vault.sandbox?.hashKey)),
            vaultReady: vaultSandboxReady,
            usingEnvVars: !vaultSandboxReady && envSandboxReady,
            demoFallbackReady: true,
          },
        },
        bkash_number: settings?.bkash_number || '',
        nagad_number: settings?.nagad_number || '',
        support_number: settings?.support_number || '',
      });
    }

    // 5. SAVE CONFIG
    if (action === 'save_config') {
      const {
        active_mode,
        eps_environment,
        show_footer_banner,
        live_credentials,
        sandbox_credentials,
        bkash_number,
        nagad_number,
        support_number,
      } = body;

      const { data: existingSettings } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', SYSTEM_SETTINGS_ID)
        .maybeSingle();

      const existingProviderCfg = parseConfigJson(existingSettings?.sms_provider_config);
      const existingVault = decryptEpsVault(existingProviderCfg.eps_vault);

      const preserveBlank = body.preserve_missing_credentials !== false && body.clear_credentials !== true;
      const mergeCreds = (
        existing: Partial<EpsCredentials> | undefined,
        incoming: Partial<EpsCredentials> | undefined
      ): Partial<EpsCredentials> | undefined => {
        if (!incoming) return existing;
        const incMerchant = incoming.merchantId !== undefined ? sanitizeCompact(incoming.merchantId) : undefined;
        const incStore = incoming.storeId !== undefined ? sanitizeCompact(incoming.storeId) : undefined;
        const incUser = incoming.userName !== undefined ? sanitizeCompact(incoming.userName) : undefined;
        const incPass = sanitizePassword(incoming.password);
        const incHash = sanitizeCompact(incoming.hashKey);
        const hasNewSecret = Boolean(incPass || incHash);

        const next: Partial<EpsCredentials> = {
          merchantId:
            incMerchant !== undefined && (incMerchant !== '' || (!preserveBlank || hasNewSecret))
              ? incMerchant
              : sanitizeCompact(existing?.merchantId),
          storeId:
            incStore !== undefined && (incStore !== '' || (!preserveBlank || hasNewSecret))
              ? incStore
              : sanitizeCompact(existing?.storeId),
          userName:
            incUser !== undefined && (incUser !== '' || (!preserveBlank || hasNewSecret))
              ? incUser
              : sanitizeCompact(existing?.userName),
          password: incPass ? incPass : sanitizePassword(existing?.password),
          hashKey: incHash ? incHash : sanitizeCompact(existing?.hashKey),
        };
        return next;
      };

      const nextVaultObj: EpsVaultData = {
        live: mergeCreds(existingVault.live, live_credentials),
        sandbox: mergeCreds(existingVault.sandbox, sandbox_credentials),
      };

      const encryptedVault = encryptEpsVault(nextVaultObj);

      // Enforce strict mutual exclusivity
      const normalizedMode: 'eps_api' | 'semi_auto' = active_mode === 'eps_api' ? 'eps_api' : 'semi_auto';
      const normalizedEnv: 'live' | 'sandbox' = eps_environment === 'sandbox' ? 'sandbox' : 'live';

      const envLiveReady = Boolean(
        sanitizeCompact(process.env.EPS_MERCHANT_ID) &&
        sanitizeCompact(process.env.EPS_STORE_ID) &&
        sanitizeCompact(process.env.EPS_USERNAME) &&
        sanitizePassword(process.env.EPS_PASSWORD) &&
        sanitizeCompact(process.env.EPS_HASH_KEY)
      );
      const isConfigured = normalizedEnv === 'sandbox' ? true : (hasCompleteCreds(nextVaultObj.live) || envLiveReady);

      const nextPaymentGateway = {
        active_mode: normalizedMode,
        eps_enabled: normalizedMode === 'eps_api',
        semi_auto_enabled: normalizedMode === 'semi_auto',
        eps_environment: normalizedEnv,
        eps_configured: isConfigured,
        show_footer_banner: show_footer_banner !== false,
      };

      const nextProviderCfg = {
        ...existingProviderCfg,
        payment_gateway: nextPaymentGateway,
        eps_vault: encryptedVault,
      };

      const updatePayload: Record<string, any> = {
        id: SYSTEM_SETTINGS_ID,
        sms_provider_config: nextProviderCfg,
      };
      if (bkash_number !== undefined) updatePayload.bkash_number = String(bkash_number).trim();
      if (nagad_number !== undefined) updatePayload.nagad_number = String(nagad_number).trim();
      if (support_number !== undefined) updatePayload.support_number = String(support_number).trim();

      const { data: saved, error: saveErr } = await supabase
        .from('system_settings')
        .upsert(updatePayload)
        .select()
        .single();

      if (saveErr) throw saveErr;

      return res.status(200).json({
        success: true,
        payment_gateway: nextPaymentGateway,
        bkash_number: saved?.bkash_number || '',
        nagad_number: saved?.nagad_number || '',
        support_number: saved?.support_number || '',
      });
    }

    // 6. TEST CONNECTION
    if (action === 'test_connection') {
      const targetEnv: 'live' | 'sandbox' = body.environment === 'sandbox' ? 'sandbox' : 'live';
      const incomingCreds: Partial<EpsCredentials> | undefined = body.credentials;

      const { data: settings } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', SYSTEM_SETTINGS_ID)
        .maybeSingle();

      const resolved = resolveEpsCredentials(settings, targetEnv);
      const mergedCreds: EpsCredentials = normalizeCreds({
        merchantId: sanitizeCompact(incomingCreds?.merchantId) || resolved.creds.merchantId,
        storeId: sanitizeCompact(incomingCreds?.storeId) || resolved.creds.storeId,
        userName: sanitizeCompact(incomingCreds?.userName) || resolved.creds.userName,
        password: sanitizePassword(incomingCreds?.password) || resolved.creds.password,
        hashKey: sanitizeCompact(incomingCreds?.hashKey) || resolved.creds.hashKey,
      });

      const hasFormOverride = Boolean(
        sanitizeCompact(incomingCreds?.merchantId) ||
        sanitizeCompact(incomingCreds?.storeId) ||
        sanitizeCompact(incomingCreds?.userName) ||
        sanitizePassword(incomingCreds?.password) ||
        sanitizeCompact(incomingCreds?.hashKey)
      );
      const effectiveSource =
        (sanitizePassword(incomingCreds?.password) || sanitizeCompact(incomingCreds?.hashKey))
          ? 'form_override'
          : (hasFormOverride && resolved.source === 'vault' ? 'vault' : resolved.source);

      if (!mergedCreds.userName || !mergedCreds.password || !mergedCreds.hashKey) {
        return res.status(400).json({
          success: false,
          environment: targetEnv,
          source: effectiveSource,
          vaultDecryptFailed: resolved.vaultDecryptFailed,
          message: `EPS ${targetEnv.toUpperCase()} ক্রেডেনশিয়াল (User Name, Password, Hash Key) সম্পূর্ণ নয়।`,
        });
      }

      const sourceLabelMap: Record<string, string> = {
        vault: 'Encrypted Vault',
        env: 'Vercel Env Vars',
        demo_sandbox: 'EPS Demo Sandbox',
        form_override: 'Form Input',
        missing: 'Missing',
      };
      const sourceLabel = sourceLabelMap[effectiveSource] || effectiveSource;

      try {
        const tokenRes = await getEpsToken(resolved.baseUrl, mergedCreds);
        return res.status(200).json({
          success: true,
          environment: targetEnv,
          source: effectiveSource,
          vaultDecryptFailed: resolved.vaultDecryptFailed,
          expireDate: tokenRes.expireDate || null,
          message: `EPS ${targetEnv.toUpperCase()} API কানেকশন সফল হয়েছে! (Source: ${sourceLabel})`,
        });
      } catch (testErr: any) {
        const rawMsg = String(testErr?.rawEpsMessage || testErr?.message || 'EPS API কানেকশন ব্যর্থ হয়েছে।');
        const isAuth = Boolean(testErr?.isEpsAuthError);
        const hint = isAuth
          ? ` — [${targetEnv.toUpperCase()} | ${sourceLabel}] চেক করুন: (১) User Name/Password সঠিক কিনা, (২) Live ও Sandbox ক্রেডেনশিয়াল মিশে গেছে কিনা, (৩) Password/Hash Key একসাথে আপডেট হয়েছে কিনা, (৪) EPS পোর্টালে অ্যাকাউন্ট লক আছে কিনা।`
          : '';
        return res.status(400).json({
          success: false,
          environment: targetEnv,
          source: effectiveSource,
          vaultDecryptFailed: resolved.vaultDecryptFailed,
          message: `${rawMsg}${hint}`,
        });
      }
    }

    return res.status(400).json({ success: false, error: `Unknown action: ${action}` });
  } catch (error: any) {
    console.error('[EPS API Error]:', error);
    return res.status(500).json({ success: false, error: error?.message || 'Internal Server Error' });
  }
}
