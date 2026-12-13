import { supabase, getAuthHeaders } from '../supabase';
import { requestManager } from '../services/RequestManager';
import { fetchAllPaginated } from './paginatedQuery';

export interface AutoRegConfig {
  enabled: boolean;
  prefix: string;
  startNumber: number;
  paddingLength: number;
}

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeDigitsToEnglish(value: string): string {
  return String(value || '').replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d] ?? d);
}

export function parseConfigJsonObject(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? { ...raw } : {};
}

export function parseRegPattern(rawPattern: string): {
  prefix: string;
  startNumber: number;
  paddingLength: number;
} {
  const raw = normalizeDigitsToEnglish(String(rawPattern || '')).trim();
  if (!raw) {
    return { prefix: 'Abc', startNumber: 1, paddingLength: 3 };
  }

  const match = raw.match(/^(.*?)([0-9]+)$/);
  if (match) {
    const prefix = match[1];
    const digits = match[2];
    const parsedNum = parseInt(digits, 10);
    return {
      prefix,
      startNumber: Number.isFinite(parsedNum) && parsedNum >= 0 ? parsedNum : 1,
      paddingLength: Math.max(1, digits.length),
    };
  }

  return { prefix: raw, startNumber: 1, paddingLength: 3 };
}

export function formatAutoRegPattern(config?: Partial<AutoRegConfig> | null): string {
  if (!config) return 'Abc001';
  const prefix = typeof config.prefix === 'string' ? config.prefix : '';
  const startNumber =
    Number.isFinite(Number(config.startNumber)) && Number(config.startNumber) >= 0
      ? Number(config.startNumber)
      : 1;
  const paddingLength =
    Number.isFinite(Number(config.paddingLength)) && Number(config.paddingLength) > 0
      ? Number(config.paddingLength)
      : 3;
  return `${prefix}${String(startNumber).padStart(paddingLength, '0')}`;
}

export function computeNextRegistrationNumber(
  existingRegNumbers: Array<string | null | undefined>,
  config?: Partial<AutoRegConfig> | null
): string {
  const prefix = typeof config?.prefix === 'string' ? config.prefix : '';
  const startNumber =
    Number.isFinite(Number(config?.startNumber)) && Number(config?.startNumber) > 0
      ? Number(config?.startNumber)
      : 1;
  const paddingLength =
    Number.isFinite(Number(config?.paddingLength)) && Number(config?.paddingLength) > 0
      ? Number(config?.paddingLength)
      : 3;

  const existingSet = new Set<string>();
  let highest = Math.max(0, startNumber - 1);

  for (const raw of existingRegNumbers) {
    const trimmed = normalizeDigitsToEnglish(String(raw || '')).trim();
    if (!trimmed) continue;
    existingSet.add(trimmed);

    if (prefix) {
      if (trimmed.startsWith(prefix)) {
        const remainder = trimmed.slice(prefix.length).trim();
        if (/^\d+$/.test(remainder)) {
          const parsed = parseInt(remainder, 10);
          if (Number.isFinite(parsed) && parsed > highest) {
            highest = parsed;
          }
        }
      }
    } else if (/^\d+$/.test(trimmed)) {
      const parsed = parseInt(trimmed, 10);
      if (Number.isFinite(parsed) && parsed > highest) {
        highest = parsed;
      }
    }
  }

  let candidateNum = highest + 1;
  let candidate = `${prefix}${String(candidateNum).padStart(paddingLength, '0')}`;
  while (existingSet.has(candidate)) {
    candidateNum += 1;
    candidate = `${prefix}${String(candidateNum).padStart(paddingLength, '0')}`;
  }

  return candidate;
}

export async function fetchNextAutoRegNumberForInstitution(
  institutionId: string,
  fallbackConfigJson?: any
): Promise<{
  nextRegNo: string;
  autoRegConfig: AutoRegConfig | null;
  liveConfig: Record<string, any>;
}> {
  let liveConfig = parseConfigJsonObject(fallbackConfigJson);

  try {
    const { data: instRow } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', institutionId)
      .maybeSingle();

    if (instRow?.config_json) {
      liveConfig = parseConfigJsonObject(instRow.config_json);
    }
  } catch {
    // Keep fallbackConfigJson if offline/transient failure
  }

  const autoReg = liveConfig?.auto_reg_config;
  if (!autoReg || autoReg.enabled !== true) {
    return {
      nextRegNo: '',
      autoRegConfig: autoReg || null,
      liveConfig,
    };
  }

  const normalizedCfg: AutoRegConfig = {
    enabled: true,
    prefix: typeof autoReg.prefix === 'string' ? autoReg.prefix : '',
    startNumber:
      Number.isFinite(Number(autoReg.startNumber)) && Number(autoReg.startNumber) > 0
        ? Number(autoReg.startNumber)
        : 1,
    paddingLength:
      Number.isFinite(Number(autoReg.paddingLength)) && Number(autoReg.paddingLength) > 0
        ? Number(autoReg.paddingLength)
        : 3,
  };

  const { data: rows, error } = await fetchAllPaginated<{ id: string; registration_number: string | null }>(
    () =>
      supabase
        .from('students')
        .select('id, registration_number')
        .eq('institution_id', institutionId),
    1000
  );

  if (error) {
    return {
      nextRegNo: formatAutoRegPattern(normalizedCfg),
      autoRegConfig: normalizedCfg,
      liveConfig,
    };
  }

  const nextRegNo = computeNextRegistrationNumber(
    (rows || []).map((r) => r.registration_number),
    normalizedCfg
  );

  return {
    nextRegNo,
    autoRegConfig: normalizedCfg,
    liveConfig,
  };
}

export async function saveInstitutionAutoRegConfig(
  institutionId: string,
  fallbackConfigJson: any,
  autoRegConfig: AutoRegConfig
): Promise<Record<string, any>> {
  let latestConfig = parseConfigJsonObject(fallbackConfigJson);

  try {
    const { data: latestRow } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', institutionId)
      .maybeSingle();
    if (latestRow?.config_json) {
      latestConfig = parseConfigJsonObject(latestRow.config_json);
    }
  } catch {
    // Fallback to provided config_json
  }

  const updatedConfig: Record<string, any> = {
    ...latestConfig,
    auto_reg_config: {
      enabled: Boolean(autoRegConfig.enabled),
      prefix: typeof autoRegConfig.prefix === 'string' ? autoRegConfig.prefix : '',
      startNumber:
        Number.isFinite(Number(autoRegConfig.startNumber)) && Number(autoRegConfig.startNumber) > 0
          ? Number(autoRegConfig.startNumber)
          : 1,
      paddingLength:
        Number.isFinite(Number(autoRegConfig.paddingLength)) && Number(autoRegConfig.paddingLength) > 0
          ? Number(autoRegConfig.paddingLength)
          : 3,
    },
  };

  requestManager.invalidatePattern(`institution:${institutionId}`);
  requestManager.invalidatePattern('institution');

  let savedViaApi = false;
  try {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/branches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'update-settings',
        institutionId,
        config_json: updatedConfig,
      }),
    });
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      if (json?.success) savedViaApi = true;
    }
  } catch {
    // Fallback to direct Supabase update
  }

  if (!savedViaApi) {
    const { error } = await supabase
      .from('institutions')
      .update({ config_json: updatedConfig })
      .eq('id', institutionId);
    if (error) throw error;
  }

  return updatedConfig;
}
