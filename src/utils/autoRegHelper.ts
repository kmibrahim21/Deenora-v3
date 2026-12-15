import { supabase, getAuthHeaders } from '../supabase';
import { requestManager } from '../services/RequestManager';
import { fetchAllPaginated } from './paginatedQuery';

export interface AutoRegConfig {
  enabled: boolean;
  prefix: string;
  startNumber: number;
  paddingLength: number;
  formatMode?: 'class_serial' | 'sequential';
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

function sortClassesForRegSerial(
  classes: Array<{ id: string; class_name?: string | null; sort_order?: number | null; created_at?: string | null }>
) {
  return [...classes].sort((a, b) => {
    const getOrder = (val: any) => {
      if (val === 0) return 0;
      if (val == null || String(val).trim() === '') return 999999;
      const num = Number(val);
      return Number.isFinite(num) ? num : 999999;
    };

    const orderA = getOrder(a.sort_order);
    const orderB = getOrder(b.sort_order);
    if (orderA !== orderB) return orderA - orderB;

    const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeA - timeB;
    }

    return (a.class_name || '').localeCompare(b.class_name || '', 'bn', { numeric: true });
  });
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
  fallbackConfigJson?: any,
  targetClassId?: string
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
    formatMode: autoReg.formatMode === 'sequential' ? 'sequential' : 'class_serial',
  };

  const { data: rows, error } = await fetchAllPaginated<{
    id: string;
    class_id: string | null;
    registration_number: string | null;
  }>(
    () =>
      supabase
        .from('students')
        .select('id, class_id, registration_number')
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

  const studentRows = rows || [];
  const allExistingSet = new Set<string>();
  for (const r of studentRows) {
    const trimmed = normalizeDigitsToEnglish(String(r.registration_number || '')).trim();
    if (trimmed) {
      allExistingSet.add(trimmed);
    }
  }

  const cleanTargetClassId = String(targetClassId || '').trim();

  // Class-wise numbering mode (default) when a target class is selected
  if (normalizedCfg.formatMode !== 'sequential' && cleanTargetClassId) {
    const classRows = studentRows.filter(
      (r) =>
        r.class_id === cleanTargetClassId &&
        r.registration_number &&
        String(r.registration_number).trim()
    );

    if (classRows.length > 0) {
      type ParsedEntry = {
        prefix: string;
        digits: string;
        num: number;
        paddingLength: number;
      };

      const prefixMatchedEntries: ParsedEntry[] = [];
      const allParsedEntries: ParsedEntry[] = [];

      for (const r of classRows) {
        const trimmed = normalizeDigitsToEnglish(String(r.registration_number || '')).trim();
        if (!trimmed) continue;

        const match = trimmed.match(/^(.*?)([0-9]+)$/);
        if (match) {
          const parsedPrefix = match[1];
          const digits = match[2];
          const num = parseInt(digits, 10);
          if (Number.isFinite(num)) {
            allParsedEntries.push({
              prefix: parsedPrefix,
              digits,
              num,
              paddingLength: Math.max(1, digits.length),
            });
          }
        }

        if (normalizedCfg.prefix) {
          if (trimmed.startsWith(normalizedCfg.prefix)) {
            const remainder = trimmed.slice(normalizedCfg.prefix.length);
            if (/^[0-9]+$/.test(remainder)) {
              const num = parseInt(remainder, 10);
              if (Number.isFinite(num)) {
                prefixMatchedEntries.push({
                  prefix: normalizedCfg.prefix,
                  digits: remainder,
                  num,
                  paddingLength: Math.max(1, remainder.length),
                });
              }
            }
          }
        } else if (/^[0-9]+$/.test(trimmed)) {
          const num = parseInt(trimmed, 10);
          if (Number.isFinite(num)) {
            prefixMatchedEntries.push({
              prefix: '',
              digits: trimmed,
              num,
              paddingLength: Math.max(1, trimmed.length),
            });
          }
        }
      }

      const activePool = prefixMatchedEntries.length > 0 ? prefixMatchedEntries : allParsedEntries;

      if (activePool.length > 0) {
        let best = activePool[0];
        for (const entry of activePool) {
          if (
            entry.num > best.num ||
            (entry.num === best.num && entry.paddingLength > best.paddingLength)
          ) {
            best = entry;
          }
        }

        let candidateNum = best.num + 1;
        const padLen = best.paddingLength || normalizedCfg.paddingLength;
        let candidate = `${best.prefix}${String(candidateNum).padStart(padLen, '0')}`;
        while (allExistingSet.has(candidate)) {
          candidateNum += 1;
          candidate = `${best.prefix}${String(candidateNum).padStart(padLen, '0')}`;
        }

        return {
          nextRegNo: candidate,
          autoRegConfig: normalizedCfg,
          liveConfig,
        };
      }
    }

    // No student in targetClassId has a numeric registration number yet -> use Bulk Generate class_serial formula
    let classSerial = 1;
    try {
      const { data: clsData } = await supabase
        .from('classes')
        .select('id, class_name, sort_order, created_at')
        .eq('institution_id', institutionId);

      if (clsData && clsData.length > 0) {
        const sortedClasses = sortClassesForRegSerial(clsData);
        const foundIdx = sortedClasses.findIndex((c) => c.id === cleanTargetClassId);
        if (foundIdx >= 0) {
          classSerial = foundIdx + 1;
        }
      }
    } catch {
      // Keep fallback classSerial = 1
    }

    let seq = 1;
    let candidate = `${normalizedCfg.prefix}${classSerial}${String(seq).padStart(normalizedCfg.paddingLength, '0')}`;
    while (allExistingSet.has(candidate)) {
      seq += 1;
      candidate = `${normalizedCfg.prefix}${classSerial}${String(seq).padStart(normalizedCfg.paddingLength, '0')}`;
    }

    return {
      nextRegNo: candidate,
      autoRegConfig: normalizedCfg,
      liveConfig,
    };
  }

  const nextRegNo = computeNextRegistrationNumber(
    studentRows.map((r) => r.registration_number),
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
      formatMode: autoRegConfig.formatMode === 'sequential' ? 'sequential' : 'class_serial',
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
