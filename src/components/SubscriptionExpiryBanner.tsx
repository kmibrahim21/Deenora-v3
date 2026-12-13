import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Calendar, Clock, CreditCard, Loader2, Phone, X } from 'lucide-react';
import { Institution, Language, SubscriptionReminderConfig, Transaction } from '../types';
import { supabase } from '../supabase';
import { requestManager } from '../services/RequestManager';
import PaymentCheckout from './PaymentCheckout';
import {
  calculateRenewalFee,
  computeMonthlyBillingMonths,
  formatMonthReadable,
  getDhakaMonthlyBannerInfo,
  toBanglaDigits,
} from '../utils/subscriptionUtils';

interface SubscriptionExpiryBannerProps {
  madrasah: Institution | null;
  profileRole?: string;
  lang: Language;
  studentCount?: number;
  variant: 'home' | 'account' | 'account-inline';
  onOpenRenewAccount?: (suggestedMonths: string[]) => void;
  onPaymentSuccess?: (trx: Transaction) => void;
}

const DEFAULT_IN_APP_BANNER: SubscriptionReminderConfig['in_app'] = {
  enabled: true,
  show_3_days_before: true,
  show_1_day_before: true,
  title_bn: 'মাসিক সাবস্ক্রিপশন নবায়ন সতর্কতা',
  message_bn: 'পেমেন্টের শেষ তারিখ ১৫ তারিখ। ১৬ তারিখে অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হয়ে যাবে।',
};

let cachedBannerConfig: SubscriptionReminderConfig['in_app'] | null = null;
let cachedBannerAt = 0;
let inFlightBannerFetch: Promise<SubscriptionReminderConfig['in_app'] | null> | null = null;

async function fetchBannerConfigCached(): Promise<SubscriptionReminderConfig['in_app'] | null> {
  const now = Date.now();
  if (cachedBannerConfig && now - cachedBannerAt < 60_000) {
    return cachedBannerConfig;
  }
  if (!inFlightBannerFetch) {
    inFlightBannerFetch = fetch('/api/system?action=get-subscription-reminder-banner')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.success && json?.banner) {
          cachedBannerConfig = json.banner;
          cachedBannerAt = Date.now();
          return json.banner as SubscriptionReminderConfig['in_app'];
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        inFlightBannerFetch = null;
      });
  }
  return inFlightBannerFetch;
}

const SubscriptionExpiryBanner: React.FC<SubscriptionExpiryBannerProps> = ({
  madrasah,
  profileRole,
  lang,
  studentCount = 0,
  variant,
  onPaymentSuccess,
}) => {
  const [inAppConfig, setInAppConfig] = useState<SubscriptionReminderConfig['in_app']>(
    () => cachedBannerConfig || DEFAULT_IN_APP_BANNER
  );

  useEffect(() => {
    let cancelled = false;
    fetchBannerConfigCached().then((banner) => {
      if (!cancelled && banner) {
        setInAppConfig(banner);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const bannerInfo = useMemo(
    () => getDhakaMonthlyBannerInfo(madrasah, profileRole, inAppConfig),
    [madrasah, profileRole, inAppConfig]
  );

  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [loadingCheckoutMeta, setLoadingCheckoutMeta] = useState(false);
  const [selectedMonthCount, setSelectedMonthCount] = useState<number>(1);
  const [resolvedStudentCount, setResolvedStudentCount] = useState<number>(studentCount);
  const [resolvedCustomFee, setResolvedCustomFee] = useState<number | null>(
    madrasah?.custom_subscription_fee ?? null
  );
  const [resolvedPackageName, setResolvedPackageName] = useState<string>(bannerInfo.packageName);
  const [resolvedPackageRate, setResolvedPackageRate] = useState<number>(bannerInfo.packageRate);
  const [onlinePaymentEnabled, setOnlinePaymentEnabled] = useState<boolean>(true);
  const [supportNumber, setSupportNumber] = useState<string>('');

  useEffect(() => {
    if (studentCount > 0) {
      setResolvedStudentCount(studentCount);
    }
  }, [studentCount]);

  useEffect(() => {
    setResolvedCustomFee(madrasah?.custom_subscription_fee ?? null);
  }, [madrasah?.custom_subscription_fee]);

  useEffect(() => {
    setResolvedPackageName(bannerInfo.packageName);
    setResolvedPackageRate(bannerInfo.packageRate);
  }, [bannerInfo.packageName, bannerInfo.packageRate]);

  const billingMonths = useMemo(
    () =>
      computeMonthlyBillingMonths(
        bannerInfo.paidMonths,
        selectedMonthCount,
        bannerInfo.currentYYYYMM
      ),
    [bannerInfo.paidMonths, selectedMonthCount, bannerInfo.currentYYYYMM]
  );

  const calculatedFee = useMemo(
    () =>
      calculateRenewalFee(
        resolvedStudentCount,
        resolvedCustomFee,
        resolvedPackageRate,
        billingMonths.length || 1
      ),
    [resolvedStudentCount, resolvedCustomFee, resolvedPackageRate, billingMonths.length]
  );

  if (!bannerInfo.shouldShow) {
    return null;
  }

  const isCritical = bannerInfo.isUrgent;
  const isDark = madrasah?.theme === 'dark';

  const handleOpenEpsRenew = async () => {
    setSelectedMonthCount(1);
    setShowCheckoutModal(true);
    setLoadingCheckoutMeta(true);
    try {
      let currentCfg: Record<string, any> = {};
      if (typeof madrasah?.config_json === 'string') {
        try {
          currentCfg = JSON.parse(madrasah.config_json) || {};
        } catch {
          currentCfg = {};
        }
      } else if (madrasah?.config_json && typeof madrasah.config_json === 'object') {
        currentCfg = madrasah.config_json as Record<string, any>;
      }
      const billingInstId = currentCfg?.parent_institution_id || madrasah?.id;

      const sysPromise = Promise.resolve(
        supabase
          .from('system_settings')
          .select('support_number, sms_provider_config')
          .eq('id', '00000000-0000-0000-0000-000000000001')
          .maybeSingle()
      );
      const pkgPromise = Promise.resolve(
        supabase
          .from('subscription_packages')
          .select('name, rate, sort_order')
          .order('sort_order', { ascending: true })
      );
      const instPromise = billingInstId
        ? Promise.resolve(
            supabase
              .from('institutions')
              .select('custom_subscription_fee, config_json')
              .eq('id', billingInstId)
              .maybeSingle()
          )
        : Promise.resolve(null);
      const stdPromise =
        resolvedStudentCount <= 0 && madrasah?.id
          ? Promise.resolve(
              supabase
                .from('students')
                .select('id', { count: 'exact', head: true })
                .eq('institution_id', madrasah.id)
                .eq('is_active', true)
                .not('class_id', 'is', null)
            )
          : Promise.resolve(null);

      const [sysRes, pkgRes, instRes, stdRes] = await Promise.all([
        sysPromise,
        pkgPromise,
        instPromise,
        stdPromise,
      ]);

      if (sysRes?.data) {
        if (sysRes.data.support_number) setSupportNumber(String(sysRes.data.support_number));
        const pCfg = (sysRes.data.sms_provider_config as any) || {};
        const pgCfg = pCfg.payment_gateway || {};
        const epsOn =
          pgCfg.active_mode === 'eps_api' ||
          pgCfg.eps_enabled === true ||
          (pCfg.eps_payment_enabled !== undefined
            ? pCfg.eps_payment_enabled !== false
            : pCfg.online_payment_enabled !== false);
        const manualOn =
          pCfg.manual_payment_enabled !== undefined
            ? pCfg.manual_payment_enabled !== false
            : pCfg.online_payment_enabled !== false;
        setOnlinePaymentEnabled(manualOn || epsOn);
      }

      let freshPkgName = '';
      let freshPkgRate = 0;
      if (instRes?.data) {
        const freshCustom = instRes.data.custom_subscription_fee;
        setResolvedCustomFee(
          freshCustom !== undefined && freshCustom !== null ? Number(freshCustom) : null
        );
        let freshCfg: Record<string, any> = {};
        if (typeof instRes.data.config_json === 'string') {
          try {
            freshCfg = JSON.parse(instRes.data.config_json) || {};
          } catch {
            freshCfg = {};
          }
        } else if (instRes.data.config_json && typeof instRes.data.config_json === 'object') {
          freshCfg = instRes.data.config_json as Record<string, any>;
        }
        const freshSubCfg =
          freshCfg.subscription && typeof freshCfg.subscription === 'object'
            ? freshCfg.subscription
            : {};
        freshPkgName = String(freshCfg.package_name || freshSubCfg.package_name || '').trim();
        freshPkgRate = Number(freshCfg.package_rate || freshSubCfg.package_rate || 0);
        if (freshPkgName) {
          setResolvedPackageName(freshPkgName);
        }
        if (freshPkgRate > 0) {
          setResolvedPackageRate(freshPkgRate);
        }
      }

      const effectivePkgName = freshPkgName || bannerInfo.packageName;
      const effectivePkgRate = freshPkgRate > 0 ? freshPkgRate : bannerInfo.packageRate;
      const pkgList = Array.isArray(pkgRes?.data) ? pkgRes.data : [];
      if (pkgList.length > 0) {
        const matched = pkgList.find((p: any) => p.name === effectivePkgName) || pkgList[0];
        if (matched) {
          if (!effectivePkgRate || effectivePkgRate <= 0) {
            setResolvedPackageRate(Number(matched.rate) || 0);
          }
          if (!effectivePkgName || effectivePkgName === 'Standard') {
            setResolvedPackageName(String(matched.name || effectivePkgName));
          }
        }
      }

      if (stdRes && typeof stdRes.count === 'number' && stdRes.count > 0) {
        setResolvedStudentCount(stdRes.count);
      }
    } catch (err) {
      console.warn('Could not load renewal metadata:', err);
    } finally {
      setLoadingCheckoutMeta(false);
    }
  };

  const containerStyle = isCritical
    ? isDark
      ? 'bg-rose-950/60 border-rose-500/45 text-white'
      : 'bg-rose-50/95 border-rose-200 text-slate-900 shadow-sm'
    : isDark
      ? 'bg-amber-950/45 border-amber-500/40 text-white'
      : 'bg-amber-50/95 border-amber-200 text-slate-900 shadow-sm';

  const iconBoxStyle = isCritical
    ? 'bg-rose-600 text-white shadow-md shadow-rose-600/25'
    : 'bg-amber-500 text-white shadow-md shadow-amber-500/20';

  const buttonStyle = isCritical
    ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-md shadow-rose-600/25'
    : 'bg-amber-600 hover:bg-amber-700 text-white shadow-md shadow-amber-600/20';

  return (
    <>
      <div
        className={`mx-1 md:mx-0 p-4 sm:p-5 rounded-3xl border transition-all ${containerStyle}`}
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${iconBoxStyle} ${
                isCritical ? 'animate-pulse' : ''
              }`}
            >
              {isCritical ? <AlertTriangle size={21} /> : <Clock size={21} />}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black font-noto ${
                    isCritical
                      ? isDark
                        ? 'bg-rose-500/25 text-rose-200'
                        : 'bg-rose-100 text-rose-800'
                      : isDark
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {lang === 'bn' ? bannerInfo.titleBn : 'Monthly Subscription Renewal'}
                </span>
                <span
                  className={`text-[11px] font-black font-noto tabular-nums ${
                    isCritical
                      ? isDark
                        ? 'text-rose-300'
                        : 'text-rose-700'
                      : isDark
                        ? 'text-amber-300'
                        : 'text-amber-700'
                  }`}
                >
                  · {lang === 'bn' ? `বকেয়া মাস: ${bannerInfo.monthLabelBn}` : `Due: ${bannerInfo.monthLabelEn}`}
                </span>
              </div>

              <h3
                className={`text-sm sm:text-base font-black font-noto tracking-tight ${
                  isCritical
                    ? isDark
                      ? 'text-rose-200'
                      : 'text-rose-900'
                    : isDark
                      ? 'text-amber-200'
                      : 'text-amber-900'
                }`}
              >
                {lang === 'bn' ? bannerInfo.headingBn : bannerInfo.headingEn}
              </h3>

              <p
                className={`text-xs font-bold font-noto leading-relaxed ${
                  isDark ? 'text-slate-300' : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? bannerInfo.messageBn : bannerInfo.messageEn}
              </p>
            </div>
          </div>

          {variant !== 'account-inline' && (
            <button
              type="button"
              onClick={handleOpenEpsRenew}
              className={`px-5 py-3 rounded-2xl text-xs sm:text-sm font-black font-noto flex items-center justify-center gap-2 transition-all active:scale-95 shrink-0 cursor-pointer ${buttonStyle} ${
                isCritical ? 'ring-2 ring-rose-400/40' : ''
              }`}
            >
              <CreditCard size={16} />
              <span>
                {lang === 'bn' ? '১ ক্লিকে EPS দিয়ে পেমেন্ট করুন' : 'Pay Now via EPS (1-Click)'}
              </span>
            </button>
          )}
        </div>
      </div>

      {showCheckoutModal &&
        madrasah &&
        createPortal(
          <div className="modal-overlay bg-slate-900/60 backdrop-blur-md z-[120] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
            <div className="w-full max-w-md max-h-[92vh] overflow-y-auto custom-scrollbar relative animate-in zoom-in-95 duration-200">
              {loadingCheckoutMeta ? (
                <div
                  className={`rounded-[2.5rem] p-10 border shadow-2xl flex flex-col items-center justify-center gap-3 ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-100 text-slate-800'
                  }`}
                >
                  <Loader2 className="animate-spin text-blue-600" size={32} />
                  <p className="text-xs font-bold font-noto text-slate-400">
                    {lang === 'bn' ? 'EPS পেমেন্ট প্রস্তুত হচ্ছে...' : 'Preparing EPS checkout...'}
                  </p>
                </div>
              ) : !onlinePaymentEnabled ? (
                <div
                  className={`rounded-[2.5rem] p-8 border shadow-2xl text-center space-y-4 relative ${
                    isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-100 text-slate-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setShowCheckoutModal(false)}
                    className="absolute top-4 right-4 w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                  <div className="w-14 h-14 bg-amber-100 text-amber-600 rounded-2xl flex items-center justify-center mx-auto">
                    <AlertTriangle size={28} />
                  </div>
                  <h3 className="text-lg font-black font-noto">
                    {lang === 'bn' ? 'অনলাইন পেমেন্ট সাময়িকভাবে বন্ধ আছে' : 'Online Payment Temporarily Off'}
                  </h3>
                  <p className="text-xs font-bold font-noto text-slate-500 leading-relaxed">
                    {lang === 'bn'
                      ? 'পেমেন্ট গেটওয়ে সাময়িকভাবে বন্ধ রয়েছে। দ্রুত সাবস্ক্রিপশন নবায়নের জন্য সাপোর্টে যোগাযোগ করুন।'
                      : 'Online payment is currently unavailable. Please contact support to renew your subscription.'}
                  </p>
                  {supportNumber && (
                    <a
                      href={`tel:${supportNumber.replace(/[^0-9+]/g, '')}`}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-blue-600 text-white text-xs font-black tabular-nums"
                    >
                      <Phone size={14} />
                      <span>{supportNumber}</span>
                    </a>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Month Count Selector Card */}
                  <div
                    className={`p-4 rounded-3xl border space-y-3 ${
                      isDark ? 'bg-slate-900/95 border-slate-700 text-slate-200' : 'bg-white/95 border-slate-200 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Calendar size={15} className="text-blue-600 shrink-0" />
                        <span className="text-xs font-black font-noto truncate">
                          {resolvedPackageName} · {lang === 'bn' ? 'কত মাসের পেমেন্ট করবেন?' : 'Select Billing Duration'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCheckoutModal(false)}
                        className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                        aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5">
                      {[1, 2, 3, 6, 12].map((count) => {
                        const active = selectedMonthCount === count;
                        return (
                          <button
                            key={count}
                            type="button"
                            onClick={() => setSelectedMonthCount(count)}
                            className={`py-2 px-1 rounded-xl text-xs font-black font-noto tabular-nums transition-all cursor-pointer border ${
                              active
                                ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                                : isDark
                                  ? 'bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {lang === 'bn' ? `${toBanglaDigits(count)} মাস` : `${count}m`}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold font-noto text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {lang === 'bn'
                          ? `মাস: ${billingMonths.map((m) => formatMonthReadable(m, 'bn')).join(', ')}`
                          : `Months: ${billingMonths.map((m) => formatMonthReadable(m, 'en')).join(', ')}`}
                      </span>
                      {calculatedFee > 0 && (
                        <span className="text-blue-600 dark:text-blue-400 font-black tabular-nums">
                          {lang === 'bn' ? `মোট: ৳${toBanglaDigits(calculatedFee)}` : `Total: ৳${calculatedFee}`}
                        </span>
                      )}
                    </div>
                  </div>

                  <PaymentCheckout
                    lang={lang}
                    madrasah={madrasah}
                    module="subscription"
                    fixedAmount={calculatedFee > 0 ? calculatedFee : undefined}
                    metadata={{
                      months: billingMonths,
                      package_name: resolvedPackageName,
                      package_rate: resolvedPackageRate,
                      subscription_type: bannerInfo.subscriptionType,
                      source: 'monthly_15th_banner',
                      expected_amount: calculatedFee,
                    }}
                    onSuccess={(trx) => {
                      setShowCheckoutModal(false);
                      if (madrasah?.id) {
                        requestManager.invalidatePattern(`institution:${madrasah.id}`);
                      }
                      if (onPaymentSuccess) onPaymentSuccess(trx);
                    }}
                    onCancel={() => setShowCheckoutModal(false)}
                  />
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default SubscriptionExpiryBanner;

