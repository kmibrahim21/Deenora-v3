import { getAuthHeaders } from 'supabase';

export interface BranchesApiResponse {
  branches?: any[];
  rootId?: string;
  branchLimit?: number;
  rootStudentLimit?: number;
  totalStudentsAllBranches?: number;
  totalTeachersAllBranches?: number;
  sharedBranchStudentLimit?: boolean;
  sharedSmsBalance?: number;
  sharedVoiceBalance?: number;
  error?: string;
  [key: string]: any;
}

interface BranchCacheEntry {
  data: BranchesApiResponse;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const STORAGE_PREFIX = 'deenora_branches_cache_v1:';

const memoryCache = new Map<string, BranchCacheEntry>();
const inFlightRequests = new Map<string, Promise<BranchesApiResponse | null>>();

function readSessionCache(institutionId: string): BranchesApiResponse | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${institutionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BranchCacheEntry;
    if (parsed && parsed.data && typeof parsed.expiresAt === 'number' && parsed.expiresAt > Date.now()) {
      return parsed.data;
    }
    sessionStorage.removeItem(`${STORAGE_PREFIX}${institutionId}`);
  } catch {
    // Ignore storage read failures
  }
  return null;
}

function writeSessionCache(institutionId: string, data: BranchesApiResponse, ttlMs: number): void {
  const entry: BranchCacheEntry = {
    data,
    expiresAt: Date.now() + ttlMs,
  };
  memoryCache.set(institutionId, entry);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`${STORAGE_PREFIX}${institutionId}`, JSON.stringify(entry));
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function getCachedBranchesSync(institutionId?: string | null): BranchesApiResponse | null {
  if (!institutionId) return null;
  const mem = memoryCache.get(institutionId);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.data;
  }
  const sess = readSessionCache(institutionId);
  if (sess) {
    memoryCache.set(institutionId, { data: sess, expiresAt: Date.now() + DEFAULT_TTL_MS });
    return sess;
  }
  return null;
}

/**
 * Shared, deduplicated, session-cached fetcher for `/api/branches` (`action: 'get-branches'`).
 * Prevents BranchSwitcher, Home, Students, and useAuth from firing duplicate /api/branches
 * requests on every mount, navigation, or dropdown click.
 */
export async function fetchBranchesCached(
  institutionId: string,
  options: { force?: boolean; ttlMs?: number } = {}
): Promise<BranchesApiResponse | null> {
  if (!institutionId) return null;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

  if (!options.force) {
    const mem = memoryCache.get(institutionId);
    if (mem && mem.expiresAt > Date.now()) {
      return mem.data;
    }
    const sess = readSessionCache(institutionId);
    if (sess) {
      memoryCache.set(institutionId, { data: sess, expiresAt: Date.now() + ttlMs });
      return sess;
    }
  }

  const existingPromise = inFlightRequests.get(institutionId);
  if (existingPromise) {
    return existingPromise;
  }

  const reqPromise = (async (): Promise<BranchesApiResponse | null> => {
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'get-branches',
          institutionId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        return data;
      }
      writeSessionCache(institutionId, data, ttlMs);
      // Also mirror under rootId and every returned branch id so switching branches hits cache immediately
      const idsToAlias = new Set<string>();
      if (data.rootId) idsToAlias.add(String(data.rootId));
      if (Array.isArray(data.branches)) {
        data.branches.forEach((b: any) => {
          if (b?.id) idsToAlias.add(String(b.id));
        });
      }
      idsToAlias.forEach((aliasId) => {
        if (aliasId !== institutionId) {
          writeSessionCache(aliasId, data, ttlMs);
        }
      });
      return data;
    } finally {
      inFlightRequests.delete(institutionId);
    }
  })();

  inFlightRequests.set(institutionId, reqPromise);
  return reqPromise;
}

export function invalidateBranchCache(institutionId?: string): void {
  if (institutionId) {
    memoryCache.delete(institutionId);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(`${STORAGE_PREFIX}${institutionId}`);
      }
    } catch {}
    return;
  }

  memoryCache.clear();
  try {
    if (typeof sessionStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => sessionStorage.removeItem(k));
    }
  } catch {}
}
