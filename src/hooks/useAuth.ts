
import { useState, useEffect, useRef } from 'react';
import { supabase, getAuthHeaders } from 'lib/supabase';
import { OfflineService } from 'services/OfflineService';
import { Profile, Institution, AcademicYear } from 'types';
import { isValidUUID } from '../utils/validation';
import { hardReload } from '../utils/reloadUtils';
import { requestManager } from 'services/RequestManager';
import { fetchBranchesCached } from '../utils/branchCache';

const ARCHIVED_YEAR_SESSION_KEY = 'deenora_viewing_archived_year_id';
const LEGACY_VIEWING_YEAR_KEY = 'selected_viewing_year';

export const useAuth = () => {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [madrasah, setMadrasah] = useState<Institution | null>(null);
  const madrasahRef = useRef<Institution | null>(null);
  useEffect(() => {
    madrasahRef.current = madrasah;
  }, [madrasah]);
  const [activeYear, setActiveYear] = useState<AcademicYear | null>(null);
  const activeYearRef = useRef<AcademicYear | null>(null);
  useEffect(() => {
    activeYearRef.current = activeYear;
  }, [activeYear]);
  const [selectedYearState, setSelectedYearState] = useState<AcademicYear | null>(() => {
    try {
      const archivedId = sessionStorage.getItem(ARCHIVED_YEAR_SESSION_KEY);
      const saved = sessionStorage.getItem(LEGACY_VIEWING_YEAR_KEY);
      if (archivedId && saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.id === archivedId) return parsed;
      }
      if (saved) return JSON.parse(saved);
      return null;
    } catch (e) {
      return null;
    }
  });
  const selectedYearRef = useRef<AcademicYear | null>(selectedYearState);
  useEffect(() => {
    selectedYearRef.current = selectedYearState;
  }, [selectedYearState]);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isArchivedEditUnlocked, setIsArchivedEditUnlocked] = useState(false);

  const setSelectedYear = (year: AcademicYear | null) => {
    selectedYearRef.current = year;
    setSelectedYearState(year);
    try {
      const realActive = activeYearRef.current;
      if (year && (!realActive || year.id !== realActive.id)) {
        // Temporary session-only viewing mode: NEVER persist to localStorage or mutate DB status
        sessionStorage.setItem(ARCHIVED_YEAR_SESSION_KEY, year.id);
        sessionStorage.setItem(LEGACY_VIEWING_YEAR_KEY, JSON.stringify(year));
      } else {
        sessionStorage.removeItem(ARCHIVED_YEAR_SESSION_KEY);
        sessionStorage.removeItem(LEGACY_VIEWING_YEAR_KEY);
      }
    } catch (e) {}
  };

  const invalidateYearScopedCaches = () => {
    try {
      requestManager.invalidatePattern('students');
      requestManager.invalidatePattern('v6_students');
      requestManager.invalidatePattern('fees');
      requestManager.invalidatePattern('stats');
      requestManager.invalidatePattern('ledger');
      requestManager.invalidatePattern('attendance');
      requestManager.invalidatePattern('exams');
      requestManager.invalidatePattern('dashboard_');
      requestManager.invalidatePattern('academic_years');
    } catch (e) {
      console.warn('[useAuth] Cache invalidation notice:', e);
    }
  };

  const resetToActiveYear = () => {
    setIsArchivedEditUnlocked(false);
    try {
      sessionStorage.removeItem(ARCHIVED_YEAR_SESSION_KEY);
      sessionStorage.removeItem(LEGACY_VIEWING_YEAR_KEY);
    } catch (e) {}
    const realActive = activeYearRef.current;
    selectedYearRef.current = realActive;
    setSelectedYearState(realActive);
    invalidateYearScopedCaches();
  };

  const viewingYear = selectedYearState || activeYear;
  const isHistoricalMode = Boolean(
    viewingYear && activeYear && viewingYear.id !== activeYear.id
  );
  const isArchivedReadOnly = Boolean(isHistoricalMode && !isArchivedEditUnlocked);

  useEffect(() => {
    setIsArchivedEditUnlocked(false);
  }, [viewingYear?.id, isHistoricalMode]);

  const fetchActiveYear = async (institutionId: string) => {
    if (!isValidUUID(institutionId)) return;
    try {
      const { data: year } = await requestManager.cachedFetch(
        'academic_years',
        (q) =>
          q
            .select('id, institution_id, year_name, start_date, end_date, status')
            .eq('institution_id', institutionId)
            .eq('status', 'active'),
        `active_year:${institutionId}`
      );

      const singleYear = Array.isArray(year) ? year[0] : year;
      if (singleYear) {
        activeYearRef.current = singleYear;
        setActiveYear(singleYear);

        // Check if current browser tab session explicitly chose a temporary archived year for THIS institution
        let sessionArchivedId: string | null = null;
        try {
          sessionArchivedId = sessionStorage.getItem(ARCHIVED_YEAR_SESSION_KEY);
        } catch (e) {}

        const currentSelected = selectedYearRef.current;
        const selectedInstId = (currentSelected as any)?.institution_id;

        if (
          sessionArchivedId &&
          isValidUUID(sessionArchivedId) &&
          sessionArchivedId !== singleYear.id
        ) {
          if (
            currentSelected &&
            currentSelected.id === sessionArchivedId &&
            (!selectedInstId || selectedInstId === institutionId)
          ) {
            // Keep valid session-only archived year active for this tab
            return;
          }
          // Resolve archived year from DB strictly scoped to current institution
          const { data: archivedRow } = await supabase
            .from('academic_years')
            .select('id, institution_id, year_name, start_date, end_date, status')
            .eq('institution_id', institutionId)
            .eq('id', sessionArchivedId)
            .maybeSingle();

          if (archivedRow && archivedRow.id !== singleYear.id) {
            selectedYearRef.current = archivedRow as AcademicYear;
            setSelectedYearState(archivedRow as AcademicYear);
            try {
              sessionStorage.setItem(LEGACY_VIEWING_YEAR_KEY, JSON.stringify(archivedRow));
            } catch (e) {}
            return;
          }
        }

        // Fresh login / new session / invalid session year: ALWAYS load real active academic year
        try {
          sessionStorage.removeItem(ARCHIVED_YEAR_SESSION_KEY);
          sessionStorage.removeItem(LEGACY_VIEWING_YEAR_KEY);
        } catch (e) {}
        selectedYearRef.current = singleYear;
        setSelectedYearState(singleYear);
      } else {
        activeYearRef.current = null;
        setActiveYear(null);
        setSelectedYear(null);
      }
    } catch (err) {
      console.error("Error fetching active year:", err);
    }
  };

  const fetchUserProfile = async (userId: string, email?: string, retryCount = 0, isBackgroundRefresh = false) => {
    if (!isValidUUID(userId)) {
      setLoading(false);
      return;
    }
    
    const userEmail = email?.trim().toLowerCase();
    const superAdminEmails = [
      'kmibrahim@gmail.com',
      'thedevomix@gmail.com',
      'ibrahimkhan269596@gmail.com',
      'admin@deenora.com'
    ];
    const isSuperAdminEmail = superAdminEmails.includes(userEmail || '');

    try {
      // Try to load from cache immediately for instant UI
      const cachedProfile = OfflineService.getCache('user_profile');
      const cachedMadrasah = OfflineService.getCache('profile');
      
      if (cachedProfile && cachedProfile.id === userId) {
        setProfile(cachedProfile);
        if (cachedMadrasah && (cachedMadrasah.id === cachedProfile.institution_id || cachedProfile.role === 'super_admin' || cachedProfile.role === 'marketer' || isSuperAdminEmail)) {
          setMadrasah(cachedMadrasah);
          setLoading(false); // Hide splash if we have cached data
        }
      } else if (cachedProfile && cachedProfile.id !== userId) {
        // Clear stale cached profile belonging to another user
        OfflineService.removeCache('user_profile');
        OfflineService.removeCache('profile');
      }

      // 1. Get the profile (Cached with Revalidation)
      const { data: profileData, error: profileError } = await requestManager.cachedFetch(
        'profiles',
        (q) => q.select('id, institution_id, full_name, role, is_active, created_at, permissions').eq('id', userId),
        `profile:${userId}`
      );
      
      if (profileError) throw profileError;

      // Handle maybeSingle
      const singleProfileData = Array.isArray(profileData) ? profileData[0] : profileData;

      if (singleProfileData) {
        let finalProfile = isSuperAdminEmail 
          ? { ...singleProfileData, email: singleProfileData.email || userEmail || '', role: 'super_admin' as const } 
          : { ...singleProfileData, email: singleProfileData.email || userEmail || '' };
          
        // If the user is a manager, prioritize individual manager permissions
        if (finalProfile.role === 'manager') {
          // If manager doesn't have permissions defined, fallback to global manager permissions
          if (!finalProfile.permissions || Object.keys(finalProfile.permissions).length === 0) {
            try {
              const { data: sysSettings } = await requestManager.cachedFetch(
                'system_settings',
                (q) => q.select('manager_permissions').eq('id', '00000000-0000-0000-0000-000000000001').single(),
                'global_manager_permissions'
              );
              if (sysSettings?.manager_permissions) {
                finalProfile = {
                  ...finalProfile,
                  permissions: sysSettings.manager_permissions
                };
              }
            } catch (err) {
              console.error("Error fetching global manager permissions:", err);
            }
          }
        }
          
        setProfile(finalProfile);
        OfflineService.setCache('user_profile', finalProfile);
        
        const isSystemStaff = finalProfile.role === 'super_admin' || finalProfile.role === 'manager';
        const isMarketerRole = finalProfile.role === 'marketer';

        // 2. Get the institution (Cached)
        if (isMarketerRole) {
          const marketerInst: Institution = {
            id: finalProfile.institution_id || '00000000-0000-0000-0000-000000000000',
            name: 'Marketer Portal',
            institution_type: 'system',
            theme: 'default',
            config_json: { modules: {} as any, result_engine: 'school', result_system: 'grading', attendance_type: 'daily', fee_structure: 'monthly', ui_mode: 'madrasah' },
            is_active: true,
            status: 'active',
            balance: 0,
            sms_balance: 0,
            is_super_admin: false,
            created_at: new Date().toISOString()
          };
          setMadrasah(marketerInst);
          OfflineService.setCache('profile', marketerInst);
        } else if (isSystemStaff) {
          const localTheme = localStorage.getItem('super_admin_theme') || 'default';
          const sysInst: Institution = {
            id: finalProfile.institution_id || '00000000-0000-0000-0000-000000000000',
            name: finalProfile.role === 'super_admin' ? 'Super Admin' : (finalProfile.full_name || 'Manager'),
            institution_type: 'system',
            theme: localTheme,
            config_json: { modules: {} },
            is_active: true,
            status: 'active',
            balance: 0,
            sms_balance: 0,
            is_super_admin: finalProfile.role === 'super_admin',
            created_at: new Date().toISOString()
          } as Institution;
          setMadrasah(sysInst);
          OfflineService.setCache('profile', sysInst);
        } else if (isValidUUID(finalProfile.institution_id)) {
          const activeBranchId = typeof window !== 'undefined' ? (sessionStorage.getItem('active_branch_id') || localStorage.getItem('active_branch_id')) : null;
          const targetInstId = (activeBranchId && isValidUUID(activeBranchId)) ? activeBranchId : finalProfile.institution_id;
          const activeYearPromise = fetchActiveYear(targetInstId);

          const { data: institutionData, error: mError } = await requestManager.cachedFetch(
            'institutions',
            (q) => q.select('id, name, address, phone, contact_email, logo_url, institution_type, institute_code, custom_subscription_fee, config_json, theme, status, is_active, is_super_admin, created_at, email, balance, sms_balance, subscription_end, voice_sender_id, sms_rate, voice_rate').eq('id', targetInstId),
            `institution:${targetInstId}`
          );

          if (mError) throw mError;
          
          let singleInstitution = Array.isArray(institutionData) ? institutionData[0] : institutionData;

          // If client-side RLS query returned null for child branch, fetch via backend API fallback
          if (!singleInstitution && targetInstId !== finalProfile.institution_id) {
            try {
              const bData = await fetchBranchesCached(finalProfile.institution_id);
              if (bData && bData.branches) {
                const found = bData.branches.find((b: any) => b.id === targetInstId);
                  if (found) {
                    singleInstitution = {
                      id: found.id,
                      name: found.name,
                      address: found.address,
                      phone: found.phone,
                      contact_email: found.contact_email,
                      logo_url: found.logo_url || null,
                      institution_type: found.institution_type,
                      status: found.status,
                      is_active: found.is_active,
                      subscription_end: found.subscription_end || null,
                      institute_code: found.institute_code || undefined,
                      custom_subscription_fee: found.custom_subscription_fee ?? null,
                      balance: found.balance,
                      sms_balance: found.sms_balance,
                      voice_sender_id: found.voice_sender_id,
                      voice_rate: found.voice_rate,
                      theme: found.theme || 'default',
                      teacherCount: found.teacherCount || 0,
                      studentCount: found.studentCount || 0,
                      config_json: {
                        ...(typeof found.config_json === 'string' ? JSON.parse(found.config_json) : (found.config_json || {})),
                        parent_institution_id: found.isMain ? null : bData.rootId
                      },
                      created_at: found.created_at
                    };
                  }
              }
            } catch (err) {
              console.warn('API branch fallback error in useAuth:', err);
            }

            if (!singleInstitution) {
              sessionStorage.removeItem('active_branch_id');
              localStorage.removeItem('active_branch_id');
              const { data: fallbackData } = await requestManager.cachedFetch(
                'institutions',
                (q) => q.select('id, name, address, phone, contact_email, logo_url, institution_type, institute_code, custom_subscription_fee, config_json, theme, status, is_active, is_super_admin, created_at, email, balance, sms_balance, subscription_end, voice_sender_id, sms_rate, voice_rate').eq('id', finalProfile.institution_id),
                `institution:${finalProfile.institution_id}`
              );
              singleInstitution = Array.isArray(fallbackData) ? fallbackData[0] : fallbackData;
            }
          }

          if (singleInstitution) {
            // Normalize config_json if stored as string
            if (typeof singleInstitution.config_json === 'string') {
              try {
                singleInstitution.config_json = JSON.parse(singleInstitution.config_json);
              } catch {
                singleInstitution.config_json = {};
              }
            }

            // Support branch allocated balance, signature, logo, photo module, and subscription inheritance from parent
            const branchCfg: any = (singleInstitution.config_json && typeof singleInstitution.config_json === 'object')
              ? singleInstitution.config_json
              : {};
            const parentInstId = branchCfg?.parent_institution_id;
            if (parentInstId && isValidUUID(parentInstId)) {
              try {
                const { data: parentInst } = await supabase
                  .from('institutions')
                  .select('sms_balance, balance, logo_url, config_json, is_active, status, subscription_end, custom_subscription_fee')
                  .eq('id', parentInstId)
                  .maybeSingle();
                if (parentInst) {
                  if (singleInstitution.sms_balance === undefined || singleInstitution.sms_balance === null) {
                    singleInstitution.sms_balance = parentInst.sms_balance || 0;
                  }
                  if (singleInstitution.balance === undefined || singleInstitution.balance === null) {
                    singleInstitution.balance = parentInst.balance || 0;
                  }
                  if (!singleInstitution.logo_url && parentInst.logo_url) {
                    singleInstitution.logo_url = parentInst.logo_url;
                  }
                  if (!(Number(singleInstitution.custom_subscription_fee || 0) > 0) && Number(parentInst.custom_subscription_fee || 0) > 0) {
                    singleInstitution.custom_subscription_fee = parentInst.custom_subscription_fee;
                  }
                  let parentCfg: any = parentInst.config_json;
                  if (typeof parentCfg === 'string') {
                    try { parentCfg = JSON.parse(parentCfg); } catch { parentCfg = {}; }
                  }
                  parentCfg = (parentCfg && typeof parentCfg === 'object') ? parentCfg : {};

                  const isBranchManuallyRestricted =
                    branchCfg.branch_manually_disabled === true || singleInstitution.status === 'suspended';

                  if (parentInst.is_active === true && parentInst.status !== 'suspended' && !isBranchManuallyRestricted) {
                    singleInstitution.is_active = true;
                    if (singleInstitution.status !== 'active') {
                      singleInstitution.status = 'active';
                    }
                    if (parentInst.subscription_end) {
                      singleInstitution.subscription_end = singleInstitution.subscription_end || parentInst.subscription_end;
                    }
                  }

                  const mergedConfig: any = { ...branchCfg };
                  if (!mergedConfig.signature_url && parentCfg.signature_url) {
                    mergedConfig.signature_url = parentCfg.signature_url;
                    if (!mergedConfig.signature_height && parentCfg.signature_height) {
                      mergedConfig.signature_height = parentCfg.signature_height;
                    }
                  }
                  if (Array.isArray(parentCfg.paid_months) && parentCfg.paid_months.length > 0) {
                    const branchPaid = Array.isArray(mergedConfig.paid_months) ? mergedConfig.paid_months : [];
                    mergedConfig.paid_months = Array.from(new Set([...branchPaid, ...parentCfg.paid_months])).sort();
                  }
                  if (parentCfg.manual_activation_month && !mergedConfig.manual_activation_month) {
                    mergedConfig.manual_activation_month = parentCfg.manual_activation_month;
                  }
                  if (parentCfg.package_name && !mergedConfig.package_name) {
                    mergedConfig.package_name = parentCfg.package_name;
                  }
                  if (parentCfg.package_rate !== undefined && mergedConfig.package_rate === undefined) {
                    mergedConfig.package_rate = parentCfg.package_rate;
                  }
                  if (parentCfg.subscription_type && !mergedConfig.subscription_type) {
                    mergedConfig.subscription_type = parentCfg.subscription_type;
                  }
                  if (parentCfg.modules?.student_photo === true) {
                    mergedConfig.modules = {
                      ...(mergedConfig.modules || {}),
                      student_photo: true
                    };
                  }
                  singleInstitution.config_json = mergedConfig;
                }
              } catch (e) {
                console.error("Error fetching parent institution shared config:", e);
              }
            }

            setMadrasah(singleInstitution);
            OfflineService.setCache('profile', singleInstitution);
            if (singleInstitution.id === targetInstId) {
              await activeYearPromise;
            } else {
              await fetchActiveYear(singleInstitution.id);
            }
          } else {
            setMadrasah(null);
          }
        }
      } else {
        // Profile record not found in profiles table
        if (isSuperAdminEmail) {
          console.log("Super admin profile missing, bootstrapping...");
          await supabase.rpc('bootstrap_super_admin', { 
            p_uid: userId, 
            p_email: userEmail 
          });
          requestManager.invalidate(`profile:${userId}`);
          return fetchUserProfile(userId, email, retryCount);
        }

        // Resilient fallback: Check if userId matches an institution record directly
        const { data: directInst } = await supabase.from('institutions').select('*').eq('id', userId).maybeSingle();
        if (directInst) {
          console.log("Direct institution found for user, synthesizing admin profile...");
          const syntheticProfile: Profile = {
            id: userId,
            institution_id: directInst.id,
            full_name: directInst.name || 'Admin',
            role: 'madrasah_admin',
            is_active: directInst.is_active ?? true,
            created_at: directInst.created_at || new Date().toISOString(),
            permissions: {}
          };
          setProfile(syntheticProfile);
          setMadrasah(directInst);
          OfflineService.setCache('user_profile', syntheticProfile);
          OfflineService.setCache('profile', directInst);
          await fetchActiveYear(directInst.id);
          return;
        }

        setAuthError("Profile not found in database. Please check if SQL triggers are running.");
      }
    } catch (err: any) {
      const errorMessage = (err?.message || '').toLowerCase();
      const isNetworkError =
        errorMessage.includes('timeout') ||
        errorMessage.includes('timed out') ||
        errorMessage.includes('abort') ||
        errorMessage.includes('fetch') ||
        errorMessage.includes('network') ||
        errorMessage.includes('load') ||
        err?.name === 'TypeError' ||
        err?.name === 'AbortError' ||
        err?.code === 'PGRST301' ||
        !navigator.onLine;

      const cachedMadrasah = OfflineService.getCache('profile');
      const cachedProfile = OfflineService.getCache('user_profile');
      const hasMatchingCachedUser = Boolean(
        cachedMadrasah && cachedProfile && (!cachedProfile.id || cachedProfile.id === userId)
      );

      // On first timeout/network error, immediately enter app using cached data and refresh silently in background
      if (isNetworkError && retryCount === 0 && !isBackgroundRefresh && hasMatchingCachedUser) {
        console.log("Slow network/timeout detected, hydrating immediately from offline cache and refreshing in background...");
        setMadrasah(cachedMadrasah);
        setProfile(cachedProfile);
        setAuthError(null);
        setLoading(false);
        setTimeout(() => {
          fetchUserProfile(userId, email, 1, true).catch(() => {});
        }, 5000);
        return;
      }

      // Skip blocking retries / fatal error UI for silent background refreshes
      if (isBackgroundRefresh && isNetworkError) {
        console.log("Silent background profile refresh skipped due to slow network/timeout.");
        return;
      }

      // Retry logic for network errors - up to 4 retries (Total 5 attempts)
      if (isNetworkError && retryCount < 4) {
        const delay = (retryCount + 1) * 2000;
        console.log(`Network error detected, retrying in ${delay/1000} seconds (Attempt ${retryCount + 1}/5)...`);
        await new Promise(resolve => setTimeout(resolve, delay));
        return fetchUserProfile(userId, email, retryCount + 1, isBackgroundRefresh);
      }

      console.error("fetchUserProfile error details:", {
        message: err?.message,
        name: err?.name,
        stack: err?.stack,
        fullError: err,
        retryCount
      });
      
      // Resilience: If it's a network error and we are super admin, we can still load
      if (isSuperAdminEmail && isNetworkError) {
        console.log("Network error but super admin detected, using local fallback...");
        setProfile({
          id: userId,
          institution_id: 'super_admin',
          full_name: 'Super Admin',
          role: 'super_admin',
          is_active: true,
          created_at: new Date().toISOString()
        } as Profile);
        
        const localTheme = localStorage.getItem('super_admin_theme') || 'default';
        setMadrasah({
          id: 'super_admin',
          name: 'Super Admin',
          institution_type: 'system',
          theme: localTheme,
          config_json: { modules: {} },
          is_active: true,
          status: 'active',
          balance: 0,
          sms_balance: 0,
          is_super_admin: true,
          created_at: new Date().toISOString()
        } as Institution);
        setAuthError(null);
        setLoading(false);
        return;
      }

      // Try to load from cache if network fails after retries
      const validCachedProfile = cachedProfile && (!cachedProfile.id || cachedProfile.id === userId) ? cachedProfile : null;
      const validCachedMadrasah = validCachedProfile ? cachedMadrasah : null;
      if (validCachedMadrasah || validCachedProfile) {
        console.log("Network error, using cached auth data...");
        if (validCachedMadrasah) setMadrasah(validCachedMadrasah);
        if (validCachedProfile) setProfile(validCachedProfile);
        
        // If we have cached data, don't show a fatal auth error for network issues
        if (isNetworkError) {
          setAuthError(null);
          setLoading(false);
          return;
        }
      }

      if (isBackgroundRefresh) {
        return;
      }

      if (isNetworkError) {
        setAuthError("ইন্টারনেট ধীরগতির হওয়ায় সার্ভার থেকে তথ্য আসতে দেরি হচ্ছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন। (Request Timeout / Connection failed)");
      } else {
        setAuthError(err.message || "An unknown authentication error occurred.");
      }
    } finally {
      if (!isBackgroundRefresh) {
        setLoading(false);
      }
    }
  };

  const refreshMadrasah = async () => {
    if (session?.user?.id) {
      try {
        const idsToInvalidate = new Set<string>();
        const activeBranchId =
          sessionStorage.getItem('active_branch_id') ||
          localStorage.getItem('active_branch_id');
        if (activeBranchId) idsToInvalidate.add(activeBranchId);
        if (madrasahRef.current?.id) idsToInvalidate.add(madrasahRef.current.id);
        if (profile?.institution_id) idsToInvalidate.add(profile.institution_id);

        for (const id of idsToInvalidate) {
          await requestManager.invalidatePattern(`institution:${id}`);
          await requestManager.invalidatePattern(`dashboard_balance:${id}`);
        }
        await requestManager.invalidatePattern(`profile:${session.user.id}`);
        OfflineService.removeCache('profile');
      } catch (err) {
        console.warn('[useAuth] Cache invalidation notice during refreshMadrasah:', err);
      }
      await fetchUserProfile(session.user.id, session.user.email);
    }
  };

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (e) {}

    localStorage.removeItem('teacher_session');
    localStorage.removeItem('parent_session');
    localStorage.removeItem('active_branch_id');
    localStorage.removeItem('m_name');
    localStorage.removeItem('selected_viewing_year');

    try {
      sessionStorage.clear();
    } catch (e) {}

    OfflineService.removeCache('profile');
    OfflineService.removeCache('user_profile');

    try {
      requestManager.invalidate();
    } catch (e) {}

    hardReload();
  };

  useEffect(() => {
    const initializeAuth = async (retryCount = 0) => {
      try {
        console.log("Initializing Auth... Attempt:", retryCount + 1);
        const { data: { session: currentSession }, error } = await supabase.auth.getSession();
        
        if (error) {
          console.error(`Auth session error (Attempt ${retryCount + 1}):`, error);
          const errorMessage = error.message.toLowerCase();

          // Retry for network issues
          const isNetworkError = errorMessage.includes('fetch') || errorMessage.includes('network');
          if (isNetworkError && retryCount < 3) {
             await new Promise(resolve => setTimeout(resolve, 2000 * (retryCount + 1)));
             return initializeAuth(retryCount + 1);
          }

          // Only force logout on definitive token errors
          const isTokenError = errorMessage.includes('refresh token') || 
                               errorMessage.includes('refresh_token_not_found') ||
                               errorMessage.includes('invalid_grant');

          if (isTokenError) {
            console.warn("Definitive token error detected, signing out...");
            await handleLogout();
            return;
          }
        }

        const parentSessionStr = localStorage.getItem('parent_session');
        const teacherSessionStr = localStorage.getItem('teacher_session');

        if (currentSession && currentSession.user) {
          setSession(currentSession);
          
          if (teacherSessionStr) {
            try {
              const teacherData = JSON.parse(teacherSessionStr);
              // Strictly verify teacher session belongs to current authenticated user ID
              if (teacherData && teacherData.id && teacherData.id === currentSession.user.id) {
                const { data: latestTeacher } = await supabase.from('teachers').select('*').eq('id', teacherData.id).maybeSingle();
                if (latestTeacher && latestTeacher.is_active) {
                  let parsedPermissions = latestTeacher.permissions || {};
                  if (typeof latestTeacher.permissions === 'string') {
                    try {
                      parsedPermissions = JSON.parse(latestTeacher.permissions);
                    } catch (e) {
                      parsedPermissions = {};
                    }
                  }
                  const profileObj = {
                    id: latestTeacher.id,
                    institution_id: latestTeacher.institution_id,
                    full_name: latestTeacher.name,
                    role: 'teacher' as const,
                    is_active: latestTeacher.is_active,
                    created_at: latestTeacher.created_at,
                    permissions: parsedPermissions
                  };
                  setProfile(profileObj);
                  OfflineService.setCache('user_profile', profileObj);
                  
                  const { data: inst } = await supabase.from('institutions').select('*').eq('id', latestTeacher.institution_id).maybeSingle();
                  if (inst) setMadrasah(inst);
                  setLoading(false);
                  return;
                }
              } else {
                // Remove mismatched teacher session
                localStorage.removeItem('teacher_session');
              }
            } catch (e) {
              localStorage.removeItem('teacher_session');
            }
          }

          // Clear parent session if an active authenticated Supabase user session exists
          localStorage.removeItem('parent_session');

          await fetchUserProfile(currentSession.user.id, currentSession.user.email);
        } else if (parentSessionStr) {
          try {
            const parentData = JSON.parse(parentSessionStr);
            if (parentData && parentData.student_id) {
              const profileObj = {
                id: parentData.student_id,
                institution_id: parentData.institution_id,
                full_name: 'Parent User',
                role: 'parent' as const,
                is_active: true,
                created_at: new Date().toISOString()
              };
              setProfile(profileObj);
              OfflineService.setCache('user_profile', profileObj);
              const hydratedInst = parentData.institution
                ? {
                    ...parentData.institution,
                    id: parentData.institution.id || parentData.institution_id,
                    name: parentData.institution.name || localStorage.getItem('m_name') || '',
                    is_active: parentData.institution.is_active ?? true,
                  }
                : {
                    id: parentData.institution_id,
                    name: localStorage.getItem('m_name') || '',
                    is_active: true,
                  };
              setMadrasah(hydratedInst as any);
              setLoading(false);
              return;
            }
          } catch (e) {}
        } else {
          localStorage.removeItem('teacher_session');
          localStorage.removeItem('parent_session');
        }
      } catch (err: any) {
        console.error("Auth initialization error:", err);
      } finally {
        setLoading(false);
      }
    };

    initializeAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      console.log("Auth Event Triggered:", event);
      if (event === 'SIGNED_OUT') {
        const hasSession = !!session;
        if (!hasSession && typeof navigator !== 'undefined' && navigator.onLine) {
          console.log("Legitimate signed out event.");
          setSession(null); 
          setMadrasah(null); 
          setProfile(null);
          localStorage.removeItem('teacher_session');
        }
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        if (session) {
          setSession(session);
          if (session.user) {
            fetchUserProfile(session.user.id, session.user.email);
          }
        }
      } else if (session) {
        setSession(session);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let channel: any;
    let pollInterval: any;
    let isRealtimeSubscribed = false;

    if (profile?.institution_id && profile.institution_id !== 'super_admin') {
      try {
        const channelName = `auth-sync-${profile.institution_id}`;
        channel = supabase
          .channel(channelName)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'institutions',
              filter: `id=eq.${profile.institution_id}`,
            },
            (payload) => {
              console.log('useAuth: Received real-time update for institution:', payload.new);
              const updatedInst = payload.new as Institution;
              setMadrasah(updatedInst);
              
              // Update RequestManager cache to prevent stale data on refresh
              if (profile?.institution_id) {
                const instId = profile.institution_id;
                // Notify the main institution cache key
                requestManager.setManualCache(`fetch:institutions:institution:${instId}`, updatedInst);
                // Notify the dashboard balance cache key used in Home.tsx
                requestManager.setManualCache(`fetch:institutions:dashboard_balance:${instId}`, updatedInst);
                
                // Update local persistence securely (matches 'profile' cache key used for institution)
                OfflineService.setCache('profile', updatedInst);
              }
            }
          );

        if (session?.user?.id) {
          channel = channel.on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${session.user.id}`,
            },
            (payload) => {
              console.log('useAuth: Received real-time update for profile:', payload.new);
              const updatedProfile = payload.new as Profile;
              setProfile(updatedProfile);
              requestManager.setManualCache(`fetch:profiles:profile:${session.user.id}`, updatedProfile);
              OfflineService.setCache('user_profile', updatedProfile);
            }
          );
        }

        channel.subscribe((status: string, err: any) => {
          isRealtimeSubscribed = status === 'SUBSCRIBED';
          if (err) {
            console.warn("Realtime subscription error:", err);
          }
        });
      } catch (e) {
        console.warn("Could not start realtime subscription:", e);
      }

      // Fallback Polling (Every 90 Seconds) only when Realtime is not subscribed
      // background-aware: only poll if tab is visible
      pollInterval = setInterval(async () => {
         if (isRealtimeSubscribed || document.visibilityState !== 'visible') return;
         
         try {
           const currentMadrasah = madrasahRef.current;
           const billingTargetId = (currentMadrasah?.config_json as any)?.parent_institution_id || currentMadrasah?.id || profile.institution_id!;
           const { data } = await supabase.from('institutions').select('balance, sms_balance').eq('id', billingTargetId).single();
           if (data) {
             setMadrasah(prev => {
                if (!prev) return prev;
                if (prev.balance !== data.balance || prev.sms_balance !== data.sms_balance) {
                    const updatedInst = { ...prev, balance: data.balance, sms_balance: data.sms_balance };
                    const instId = prev.id;
                    requestManager.setManualCache(`fetch:institutions:institution:${instId}`, updatedInst);
                    requestManager.setManualCache(`fetch:institutions:dashboard_balance:${instId}`, updatedInst);
                    OfflineService.setCache('profile', updatedInst);
                    return updatedInst;
                }
                return prev;
             });
           }
         } catch (e) {}
      }, 90000);
    }

    return () => {
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch (e) {
          console.warn("Error removing channel:", e);
        }
      }
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [profile?.institution_id, session?.user?.id]);

  const switchBranch = async (branchId: string) => {
    if (!branchId) return;
    try {
      sessionStorage.removeItem('selected_viewing_year');
      localStorage.removeItem('selected_viewing_year');
    } catch (e) {}
    if (branchId === profile?.institution_id) {
      sessionStorage.removeItem('active_branch_id');
      localStorage.removeItem('active_branch_id');
    } else {
      sessionStorage.setItem('active_branch_id', branchId);
      localStorage.setItem('active_branch_id', branchId);
    }
    requestManager.invalidatePattern('students');
    requestManager.invalidatePattern('classes');
    requestManager.invalidatePattern('v6_students');
    requestManager.invalidatePattern('active_year');
    requestManager.invalidatePattern('academic_years');
    requestManager.invalidate(`institution:${branchId}`);
    requestManager.invalidate(`active_year:${branchId}`);
    if (profile?.id) {
      requestManager.invalidate(`profile:${profile.id}`);
    }
    try {
      await requestManager.invalidate();
    } catch (e) {
      console.warn('Error clearing cache on branch switch:', e);
    }
    OfflineService.removeCache('profile');
    OfflineService.removeCache('user_profile');
    window.location.reload();
  };

  const activeBranchId = typeof window !== 'undefined' ? (sessionStorage.getItem('active_branch_id') || localStorage.getItem('active_branch_id')) : null;

  return { 
    session, 
    profile, 
    madrasah, 
    activeYear, 
    selectedYear: viewingYear || activeYear, 
    setSelectedYear, 
    isHistoricalMode, 
    isArchivedEditUnlocked,
    isArchivedReadOnly,
    unlockArchivedYearEdit: () => setIsArchivedEditUnlocked(true),
    lockArchivedYearEdit: () => setIsArchivedEditUnlocked(false),
    resetToActiveYear, 
    isViewingArchivedYear: isHistoricalMode,
    viewedAcademicYear: viewingYear || activeYear,
    realActiveAcademicYear: activeYear,
    returnToActiveYear: resetToActiveYear,
    loading, 
    authError, 
    handleLogout, 
    refreshMadrasah,
    activeBranchId,
    switchBranch
  };
};
