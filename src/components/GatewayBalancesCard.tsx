import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, MessageSquare, Send, Mic, AlertTriangle, WifiOff, Wallet } from 'lucide-react';
import { getAuthHeaders } from 'supabase';
import { Language } from 'types';

export interface SingleGatewayBalance {
  ok: boolean;
  balance: number | null;
  error: string | null;
  raw?: string;
}

export interface GatewayBalancesSnapshot {
  reve: SingleGatewayBalance;
  automas: SingleGatewayBalance;
  awaj: SingleGatewayBalance;
  checkedAt: string;
}

interface GatewayBalancesCardProps {
  theme?: string;
  lang?: Language;
  className?: string;
}

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes in-memory cache
const LOW_BALANCE_AMBER_THRESHOLD = 500;
const LOW_BALANCE_RED_THRESHOLD = 100;

let cachedBalances: GatewayBalancesSnapshot | null = null;
let cachedAtMs = 0;
let inFlightFetch: Promise<GatewayBalancesSnapshot> | null = null;

function isCacheFresh(): boolean {
  return Boolean(cachedBalances && cachedAtMs > 0 && Date.now() - cachedAtMs < CACHE_TTL_MS);
}

function parseAwajBalancePayload(payload: any): SingleGatewayBalance {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, balance: null, error: 'Invalid Awaj response' };
  }
  if (payload.success === false && payload.error) {
    return { ok: false, balance: null, error: String(payload.error).slice(0, 80) };
  }
  const rawBal =
    payload.balance !== undefined
      ? payload.balance
      : payload.data?.balance !== undefined
        ? payload.data.balance
        : payload.data?.credit;

  if (rawBal === undefined || rawBal === null || rawBal === '') {
    return { ok: false, balance: null, error: String(payload.error || 'Balance unavailable').slice(0, 80) };
  }

  const num = Number(String(rawBal).replace(/,/g, '').trim());
  if (!Number.isFinite(num)) {
    return { ok: false, balance: null, error: 'Invalid balance format' };
  }
  return { ok: true, balance: num, error: null };
}

async function fetchLiveGatewayBalances(forceRefresh = false): Promise<GatewayBalancesSnapshot> {
  if (!forceRefresh && isCacheFresh() && cachedBalances) {
    return cachedBalances;
  }

  if (!forceRefresh && inFlightFetch) {
    return inFlightFetch;
  }

  const run = async (): Promise<GatewayBalancesSnapshot> => {
    const authHeaders = await getAuthHeaders();

    const smsPromise = (async (): Promise<{ reve: SingleGatewayBalance; automas: SingleGatewayBalance; checkedAt?: string }> => {
      try {
        const res = await fetch('/api/sms', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({ action: 'get_gateway_balances' }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          const errMsg = String(json?.error || `HTTP ${res.status}`).slice(0, 80);
          return {
            reve: { ok: false, balance: null, error: errMsg },
            automas: { ok: false, balance: null, error: errMsg },
          };
        }
        return {
          reve: {
            ok: Boolean(json.reve?.ok),
            balance: typeof json.reve?.balance === 'number' && Number.isFinite(json.reve.balance) ? json.reve.balance : null,
            error: json.reve?.error ? String(json.reve.error).slice(0, 80) : null,
            raw: json.reve?.raw,
          },
          automas: {
            ok: Boolean(json.automas?.ok),
            balance: typeof json.automas?.balance === 'number' && Number.isFinite(json.automas.balance) ? json.automas.balance : null,
            error: json.automas?.error ? String(json.automas.error).slice(0, 80) : null,
            raw: json.automas?.raw,
          },
          checkedAt: json.checked_at,
        };
      } catch {
        return {
          reve: { ok: false, balance: null, error: 'Gateway unreachable' },
          automas: { ok: false, balance: null, error: 'Gateway unreachable' },
        };
      }
    })();

    const awajPromise = (async (): Promise<SingleGatewayBalance> => {
      try {
        const res = await fetch('/api/awaj/balance', {
          method: 'GET',
          headers: authHeaders,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, balance: null, error: String(json?.error || `HTTP ${res.status}`).slice(0, 80) };
        }
        return parseAwajBalancePayload(json);
      } catch {
        return { ok: false, balance: null, error: 'Awaj unreachable' };
      }
    })();

    const [smsRes, awajRes] = await Promise.all([smsPromise, awajPromise]);

    const snapshot: GatewayBalancesSnapshot = {
      reve: smsRes.reve,
      automas: smsRes.automas,
      awaj: awajRes,
      checkedAt: smsRes.checkedAt || new Date().toISOString(),
    };

    cachedBalances = snapshot;
    cachedAtMs = Date.now();
    return snapshot;
  };

  inFlightFetch = run().finally(() => {
    inFlightFetch = null;
  });

  return inFlightFetch;
}

function formatTaka(value: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return '';
  }
}

function getShortErrorLabel(error: string | null, lang: Language): string {
  const err = (error || '').toLowerCase();
  if (err.includes('not configured')) {
    return lang === 'bn' ? 'কনফিগার নেই' : 'Not Configured';
  }
  if (err.includes('timed out') || err.includes('timeout')) {
    return lang === 'bn' ? 'টাইমআউট' : 'Timed Out';
  }
  if (err.includes('unauthorized') || err.includes('forbidden')) {
    return lang === 'bn' ? 'অনুমতি নেই' : 'Unauthorized';
  }
  return lang === 'bn' ? 'সংযোগ ব্যর্থ' : 'Unreachable';
}

const GatewayBalancesCard: React.FC<GatewayBalancesCardProps> = ({
  theme = 'light',
  lang = 'bn',
  className = '',
}) => {
  const isDark = theme === 'dark';
  const [data, setData] = useState<GatewayBalancesSnapshot | null>(() => (isCacheFresh() ? cachedBalances : null));
  const [loading, setLoading] = useState<boolean>(() => !isCacheFresh());
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const mountedRef = useRef(true);

  const loadBalances = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else if (!isCacheFresh()) {
      setLoading(true);
    }

    try {
      const snapshot = await fetchLiveGatewayBalances(forceRefresh);
      if (mountedRef.current) {
        setData(snapshot);
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    loadBalances(false);
    return () => {
      mountedRef.current = false;
    };
  }, [loadBalances]);

  const gateways: Array<{
    key: 'reve' | 'automas' | 'awaj';
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    iconBgLight: string;
    iconBgDark: string;
    state: SingleGatewayBalance | null;
  }> = [
    {
      key: 'reve',
      title: 'REVE SMS',
      subtitle: 'Masking SMS',
      icon: <MessageSquare size={18} />,
      iconBgLight: 'bg-blue-50 text-blue-600',
      iconBgDark: 'bg-blue-900/30 text-blue-400',
      state: data?.reve || null,
    },
    {
      key: 'automas',
      title: 'Automas',
      subtitle: 'Non-Masking SMS',
      icon: <Send size={18} />,
      iconBgLight: 'bg-indigo-50 text-indigo-600',
      iconBgDark: 'bg-indigo-900/30 text-indigo-400',
      state: data?.automas || null,
    },
    {
      key: 'awaj',
      title: 'Awaj Digital',
      subtitle: 'Voice Broadcast',
      icon: <Mic size={18} />,
      iconBgLight: 'bg-emerald-50 text-emerald-600',
      iconBgDark: 'bg-emerald-900/30 text-emerald-400',
      state: data?.awaj || null,
    },
  ];

  const checkedTimeLabel = data?.checkedAt ? formatShortTime(data.checkedAt) : '';

  return (
    <div
      className={`${
        isDark
          ? 'bg-slate-900 border-slate-800'
          : 'bg-white border-slate-100 shadow-sm'
      } rounded-[1.75rem] md:rounded-[2.5rem] border p-4 md:p-6 transition-all ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl md:rounded-2xl flex items-center justify-center shrink-0 ${
              isDark ? 'bg-slate-800 text-blue-400' : 'bg-blue-50 text-blue-600'
            }`}
          >
            <Wallet size={18} />
          </div>
          <div className="min-w-0">
            <h3
              className={`text-sm md:text-base font-black font-noto tracking-tight truncate ${
                isDark ? 'text-white' : 'text-[#1E3A8A]'
              }`}
            >
              {lang === 'bn' ? 'লাইভ গেটওয়ে ব্যালেন্স' : 'Live Gateway Balances'}
            </h3>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider truncate">
              {checkedTimeLabel
                ? `${lang === 'bn' ? 'সর্বশেষ আপডেট' : 'Updated'}: ${checkedTimeLabel}`
                : 'REVE · Automas · Awaj Digital'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadBalances(true)}
          disabled={loading || refreshing}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black font-noto border transition-all active:scale-95 disabled:opacity-50 shrink-0 ${
            isDark
              ? 'bg-slate-800 border-slate-700 text-blue-400 hover:bg-slate-700'
              : 'bg-slate-50 border-slate-200 text-blue-600 hover:bg-blue-50'
          }`}
        >
          <RefreshCw size={14} className={loading || refreshing ? 'animate-spin' : ''} />
          <span>{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {/* 3-Column Gateway Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-4">
        {gateways.map((gw) => {
          const st = gw.state;
          const isInitialSkeleton = loading && !st;
          const isOk = Boolean(st?.ok && st.balance !== null);
          const balanceVal = isOk ? (st!.balance as number) : null;
          const isCritical = balanceVal !== null && balanceVal < LOW_BALANCE_RED_THRESHOLD;
          const isLow = balanceVal !== null && balanceVal >= LOW_BALANCE_RED_THRESHOLD && balanceVal < LOW_BALANCE_AMBER_THRESHOLD;

          const statusDotClass = !st
            ? 'bg-slate-400'
            : !isOk || isCritical
              ? 'bg-rose-500'
              : isLow
                ? 'bg-amber-500'
                : 'bg-emerald-500';

          const cardBorderClass = isDark
            ? !st
              ? 'bg-slate-800/70 border-slate-700/80'
              : !isOk || isCritical
                ? 'bg-slate-800/70 border-rose-500/40'
                : isLow
                  ? 'bg-slate-800/70 border-amber-500/40'
                  : 'bg-slate-800/70 border-slate-700/80 hover:border-emerald-500/30'
            : !st
              ? 'bg-slate-50/70 border-slate-100'
              : !isOk || isCritical
                ? 'bg-rose-50/40 border-rose-200/80'
                : isLow
                  ? 'bg-amber-50/50 border-amber-200/80'
                  : 'bg-slate-50/70 border-slate-100 hover:border-emerald-200';

          return (
            <div
              key={gw.key}
              className={`rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 ${cardBorderClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isDark ? gw.iconBgDark : gw.iconBgLight
                    }`}
                  >
                    {gw.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
                      <h4
                        className={`text-xs md:text-sm font-black truncate ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {gw.title}
                      </h4>
                    </div>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider truncate mt-0.5">
                      {gw.subtitle}
                    </p>
                  </div>
                </div>

                {!isInitialSkeleton && st && (
                  <>
                    {!isOk ? (
                      <span
                        title={st.error || undefined}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black font-noto shrink-0 ${
                          isDark
                            ? 'bg-rose-950/70 text-rose-300 border border-rose-800/60'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        <WifiOff size={10} />
                        {getShortErrorLabel(st.error, lang)}
                      </span>
                    ) : isCritical || isLow ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black font-noto shrink-0 ${
                          isCritical
                            ? isDark
                              ? 'bg-rose-950/70 text-rose-300 border border-rose-800/60'
                              : 'bg-rose-100 text-rose-700'
                            : isDark
                              ? 'bg-amber-950/70 text-amber-300 border border-amber-800/60'
                              : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        <AlertTriangle size={10} />
                        {lang === 'bn' ? 'কম ব্যালেন্স' : 'Low'}
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black font-noto shrink-0 ${
                          isDark
                            ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {lang === 'bn' ? 'সচল' : 'Active'}
                      </span>
                    )}
                  </>
                )}
              </div>

              <div className="pt-1">
                {isInitialSkeleton ? (
                  <div className="space-y-1.5 animate-pulse">
                    <div className={`h-7 w-28 rounded-lg ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} />
                  </div>
                ) : isOk && balanceVal !== null ? (
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className={`text-xl md:text-2xl font-black tabular-nums tracking-tight ${
                        isCritical
                          ? 'text-rose-500'
                          : isLow
                            ? 'text-amber-500'
                            : isDark
                              ? 'text-white'
                              : 'text-slate-900'
                      }`}
                    >
                      ৳ {formatTaka(balanceVal)}
                    </span>
                  </div>
                ) : (
                  <p
                    title={st?.error || undefined}
                    className={`text-xs font-bold truncate ${
                      isDark ? 'text-rose-300/90' : 'text-rose-600'
                    }`}
                  >
                    {st?.error || (lang === 'bn' ? 'ব্যালেন্স পাওয়া যায়নি' : 'Balance unavailable')}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default GatewayBalancesCard;
