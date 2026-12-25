export type PaidAddonKey = 'public_website' | 'hostel_library' | 'hifz_tracker';

export interface SubscriptionBillingConfig {
  rate_mode?: 'auto' | 'fixed'; // 'auto' = >200 students ? students*1 : packageRate; 'fixed' = fixed_base_rate (never overwritten by student count)
  fixed_base_rate?: number | null;
  recurring_discount?: number; // permanent monthly discount (BDT/month)
  addon_prices?: Partial<Record<PaidAddonKey, number>>; // default 50 when newly toggled ON; 0 = Free
}

export interface PaidAddonDefinition {
  key: PaidAddonKey;
  labelEn: string;
  labelBn: string;
  shortBadge: string;
  defaultPrice: number;
  moduleKeys: string[];
}

export const PAID_ADDON_DEFINITIONS: PaidAddonDefinition[] = [
  {
    key: 'public_website',
    labelEn: 'Public Website',
    labelBn: 'পাবলিক ওয়েবসাইট',
    shortBadge: 'Web',
    defaultPrice: 50,
    moduleKeys: ['public_website'],
  },
  {
    key: 'hostel_library',
    labelEn: 'Hostel & Library Management',
    labelBn: 'হোস্টেল ও লাইব্রেরি ম্যানেজমেন্ট',
    shortBadge: 'Hostel+Lib',
    defaultPrice: 50,
    moduleKeys: ['hostel_management', 'library'],
  },
  {
    key: 'hifz_tracker',
    labelEn: 'Hifz Tracker',
    labelBn: 'হিফজ ট্র্যাকার',
    shortBadge: 'Hifz',
    defaultPrice: 50,
    moduleKeys: ['hifz_tracker'],
  },
];

export const PAID_ADDON_MODULE_KEYS = [
  'public_website',
  'hostel_management',
  'library',
  'hifz_tracker',
] as const;

export interface ActivePaidAddon {
  key: PaidAddonKey;
  labelEn: string;
  labelBn: string;
  shortBadge: string;
  price: number;
  isFree: boolean;
}

export interface SubscriptionBillingBreakdown {
  rateMode: 'auto' | 'fixed';
  autoBaseRate: number;
  fixedBaseRate: number | null;
  baseRate: number;
  activeAddons: ActivePaidAddon[];
  addonsTotal: number;
  recurringDiscount: number;
  netMonthlyRate: number;
  hasExplicitBillingConfig: boolean;
  shouldSyncCustomFeeColumn: boolean;
  syncedCustomFeeValue: number | null;
}

export function parseInstitutionConfig(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? (raw as Record<string, any>) : {};
}

export function isPaidAddonEnabled(
  addonKey: PaidAddonKey,
  modules?: Record<string, boolean> | null
): boolean {
  if (!modules || typeof modules !== 'object') return false;
  if (addonKey === 'public_website') return Boolean(modules.public_website);
  if (addonKey === 'hostel_library') {
    return Boolean(modules.hostel_management || modules.library);
  }
  if (addonKey === 'hifz_tracker') return Boolean(modules.hifz_tracker);
  return false;
}

export function applyPaidAddonToggleToModules(
  modules: Record<string, boolean>,
  addonKey: PaidAddonKey,
  enabled: boolean
): Record<string, boolean> {
  if (addonKey === 'public_website') {
    return { ...modules, public_website: enabled };
  }
  if (addonKey === 'hostel_library') {
    return { ...modules, hostel_management: enabled, library: enabled };
  }
  if (addonKey === 'hifz_tracker') {
    return { ...modules, hifz_tracker: enabled };
  }
  return { ...modules };
}

export function resolveSubscriptionBillingState(params: {
  configJson?: unknown;
  customSubscriptionFee?: number | string | null;
  billingConfigOverride?: SubscriptionBillingConfig | null;
}): {
  rateMode: 'auto' | 'fixed';
  fixedBaseRate: number | null;
  recurringDiscount: number;
  addonPrices: Partial<Record<PaidAddonKey, number>>;
  hasExplicitBillingConfig: boolean;
} {
  const cfg = parseInstitutionConfig(params.configJson);
  const rawStored =
    params.billingConfigOverride !== undefined && params.billingConfigOverride !== null
      ? params.billingConfigOverride
      : cfg?.subscription_billing;
  const hasExplicitBillingConfig = Boolean(rawStored && typeof rawStored === 'object');
  const sb: SubscriptionBillingConfig = hasExplicitBillingConfig ? rawStored : {};

  const legacyCustomNum = Number(params.customSubscriptionFee ?? 0);
  const hasLegacyCustomFee = Number.isFinite(legacyCustomNum) && legacyCustomNum > 0;

  let rateMode: 'auto' | 'fixed';
  let fixedBaseRate: number | null = null;

  if (hasExplicitBillingConfig) {
    if (sb.rate_mode === 'fixed') {
      rateMode = 'fixed';
    } else if (sb.rate_mode === 'auto') {
      rateMode = 'auto';
    } else {
      rateMode = hasLegacyCustomFee ? 'fixed' : 'auto';
    }

    if (
      sb.fixed_base_rate !== undefined &&
      sb.fixed_base_rate !== null &&
      String(sb.fixed_base_rate).trim() !== '' &&
      Number.isFinite(Number(sb.fixed_base_rate))
    ) {
      fixedBaseRate = Math.max(0, Number(sb.fixed_base_rate));
    } else if (rateMode === 'fixed' && hasLegacyCustomFee) {
      fixedBaseRate = legacyCustomNum;
    }
  } else {
    // Backwards compatibility: preserve existing custom_subscription_fee as Fixed Custom Rate
    if (hasLegacyCustomFee) {
      rateMode = 'fixed';
      fixedBaseRate = legacyCustomNum;
    } else {
      rateMode = 'auto';
      fixedBaseRate = null;
    }
  }

  const recurringDiscount =
    sb.recurring_discount !== undefined &&
    sb.recurring_discount !== null &&
    Number.isFinite(Number(sb.recurring_discount))
      ? Math.max(0, Number(sb.recurring_discount))
      : 0;

  const addonPrices: Partial<Record<PaidAddonKey, number>> = {};
  if (sb.addon_prices && typeof sb.addon_prices === 'object') {
    for (const def of PAID_ADDON_DEFINITIONS) {
      const rawPrice = sb.addon_prices[def.key];
      if (
        rawPrice !== undefined &&
        rawPrice !== null &&
        String(rawPrice).trim() !== '' &&
        Number.isFinite(Number(rawPrice))
      ) {
        addonPrices[def.key] = Math.max(0, Number(rawPrice));
      }
    }
  }

  return {
    rateMode,
    fixedBaseRate,
    recurringDiscount,
    addonPrices,
    hasExplicitBillingConfig,
  };
}

export function calculateSubscriptionBilling(params: {
  studentCount?: number | null;
  packageRate?: number | null;
  customSubscriptionFee?: number | string | null;
  configJson?: unknown;
  modulesOverride?: Record<string, boolean> | null;
  billingConfigOverride?: SubscriptionBillingConfig | null;
}): SubscriptionBillingBreakdown {
  const cfg = parseInstitutionConfig(params.configJson);
  const modules: Record<string, boolean> =
    params.modulesOverride ??
    (cfg?.modules && typeof cfg.modules === 'object' ? cfg.modules : {});

  const safeStudents = Math.max(0, Number(params.studentCount || 0));
  const rawPackageRate =
    params.packageRate !== undefined && params.packageRate !== null
      ? Number(params.packageRate || 0)
      : Number(cfg?.package_rate || 0);
  const safePackageRate = Number.isFinite(rawPackageRate) ? Math.max(0, rawPackageRate) : 0;

  const resolved = resolveSubscriptionBillingState({
    configJson: cfg,
    customSubscriptionFee: params.customSubscriptionFee,
    billingConfigOverride: params.billingConfigOverride,
  });

  const autoBaseRate = safeStudents > 200 ? safeStudents * 1 : safePackageRate;
  const baseRate =
    resolved.rateMode === 'fixed' && resolved.fixedBaseRate !== null
      ? resolved.fixedBaseRate
      : autoBaseRate;

  const activeAddons: ActivePaidAddon[] = [];
  for (const def of PAID_ADDON_DEFINITIONS) {
    if (!isPaidAddonEnabled(def.key, modules)) continue;
    // Backwards compatibility: existing enabled add-ons without an explicit price entry default to 0
    // until Super Admin explicitly sets or toggles them ON in the Subscription tab.
    const price =
      resolved.addonPrices[def.key] !== undefined
        ? Math.max(0, Number(resolved.addonPrices[def.key]))
        : 0;
    activeAddons.push({
      key: def.key,
      labelEn: def.labelEn,
      labelBn: def.labelBn,
      shortBadge: def.shortBadge,
      price,
      isFree: price === 0,
    });
  }

  const addonsTotal = activeAddons.reduce((sum, item) => sum + item.price, 0);
  const recurringDiscount = resolved.recurringDiscount;
  const netMonthlyRate = Math.max(0, Math.round(baseRate + addonsTotal - recurringDiscount));

  const shouldSyncCustomFeeColumn =
    resolved.rateMode === 'fixed' || addonsTotal > 0 || recurringDiscount > 0;

  return {
    rateMode: resolved.rateMode,
    autoBaseRate,
    fixedBaseRate: resolved.fixedBaseRate,
    baseRate,
    activeAddons,
    addonsTotal,
    recurringDiscount,
    netMonthlyRate,
    hasExplicitBillingConfig: resolved.hasExplicitBillingConfig,
    shouldSyncCustomFeeColumn,
    syncedCustomFeeValue: shouldSyncCustomFeeColumn ? netMonthlyRate : null,
  };
}

export function buildSubscriptionBillingConfigPayload(params: {
  rateMode: 'auto' | 'fixed';
  fixedBaseRate: number | '' | null;
  recurringDiscount: number;
  addonPrices: Partial<Record<PaidAddonKey, number>>;
}): SubscriptionBillingConfig {
  const cleanAddonPrices: Partial<Record<PaidAddonKey, number>> = {};
  for (const def of PAID_ADDON_DEFINITIONS) {
    const val = params.addonPrices[def.key];
    if (val !== undefined && val !== null && Number.isFinite(Number(val))) {
      cleanAddonPrices[def.key] = Math.max(0, Number(val));
    }
  }

  return {
    rate_mode: params.rateMode,
    fixed_base_rate:
      params.rateMode === 'fixed' &&
      params.fixedBaseRate !== '' &&
      params.fixedBaseRate !== null &&
      Number.isFinite(Number(params.fixedBaseRate))
        ? Math.max(0, Number(params.fixedBaseRate))
        : null,
    recurring_discount: Math.max(0, Number(params.recurringDiscount) || 0),
    addon_prices: cleanAddonPrices,
  };
}

export function getNextUnpaidMonths(
  paidMonths: string[],
  count: number,
  now: Date = new Date()
): { months: string[]; startYear: number } {
  const safeCount = Math.max(1, Math.floor(count));
  const validPaid = (Array.isArray(paidMonths) ? paidMonths : [])
    .map((m) => String(m || '').trim())
    .filter((m) => /^\d{4}-\d{2}$/.test(m))
    .sort();
  const paidSet = new Set(validPaid);

  let cursorYear = now.getFullYear();
  let cursorMonthIdx = now.getMonth(); // 0-indexed

  if (validPaid.length > 0) {
    const latest = validPaid[validPaid.length - 1];
    const [yStr, mStr] = latest.split('-');
    const latestYear = parseInt(yStr, 10);
    const latestMonthIdx = parseInt(mStr, 10) - 1;
    if (Number.isFinite(latestYear) && Number.isFinite(latestMonthIdx)) {
      const nextDate = new Date(latestYear, latestMonthIdx + 1, 1);
      cursorYear = nextDate.getFullYear();
      cursorMonthIdx = nextDate.getMonth();
    }
  }

  const result: string[] = [];
  let guard = 0;
  while (result.length < safeCount && guard < 120) {
    const d = new Date(cursorYear, cursorMonthIdx + guard, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!paidSet.has(key)) {
      result.push(key);
    }
    guard += 1;
  }

  const startYear =
    result.length > 0 ? parseInt(result[0].split('-')[0], 10) || now.getFullYear() : now.getFullYear();

  return { months: result, startYear };
}
