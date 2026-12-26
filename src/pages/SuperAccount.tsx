
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Loader2, User as UserIcon, ShieldCheck, ChevronRight, ChevronDown, Smartphone, Save, Sliders, CreditCard, LayoutDashboard, X, Play, Mic, Moon, Sun, Languages, Globe, CheckCircle2, Package, Plus, Trash2, Edit2, ArrowLeft, ArrowRight, Calendar, Award, Type, Shield, Users2, UserPlus, Trash, Building2, BarChart3, Link2, Youtube, ExternalLink, Eye, EyeOff, Clock, Pause, XCircle, RefreshCw, Volume2, VolumeX, AlertCircle, FileAudio, RotateCcw, Zap, Upload, Wifi, PhoneCall } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { linkifyMarkdown, getMarkdownComponents } from 'utils/markdownUtils';
import { supabase, smsApi, getAuthHeaders } from 'supabase';
import { Institution, Language, View, SubscriptionPackage, SmsProviderConfig, PaymentGatewayConfig } from 'types';
import { t } from 'translations';
import { globalAudioPlayer } from '../utils/audioPlayer';
import SubscriptionReminderControlModal from '../components/SubscriptionReminderControlModal';
import GatewayBalancesCard from '../components/GatewayBalancesCard';

interface SuperAccountProps {
  lang: Language;
  setLang: (l: Language) => void;
  setView: (view: View) => void;
  onLogout: () => void;
  onProfileUpdate?: () => void;
  initialMadrasah: Institution | null;
  setStatusModal: (modal: { show: boolean; type: 'success' | 'error'; title: string; message: string }) => void;
  dataVersion?: number;
  triggerRefresh?: () => void;
  profile: any;
}

const superAccountVoiceCache = {
  globalVoices: null as any[] | null,
  lastFetched: 0,
};
const SUPER_VOICE_CACHE_TTL = 2 * 60 * 1000;

const SuperAccount: React.FC<SuperAccountProps> = ({ lang, setLang, setView, onLogout, onProfileUpdate, initialMadrasah, setStatusModal, dataVersion, triggerRefresh, profile }) => {
  const isSuperAdmin = profile?.role === 'super_admin';
  const isManager = profile?.role === 'manager';
  const [madrasah, setMadrasah] = useState<Institution | null>(initialMadrasah);
  const [saving, setSaving] = useState(false);
  const [isEditingBulkSMS, setIsEditingBulkSMS] = useState(false);
  const [isEditingGlobalUpdate, setIsEditingGlobalUpdate] = useState(false);
  const [isEditingPayment, setIsEditingPayment] = useState(false);
  const [isEditingPersonalApi, setIsEditingPersonalApi] = useState(false);
  const [isEditingManagerPermissions, setIsEditingManagerPermissions] = useState(false);
  const [isEditingStaff, setIsEditingStaff] = useState(false);
  const [isEditingPackages, setIsEditingPackages] = useState(false);
  const [showPackageForm, setShowPackageForm] = useState(false);
  const [packages, setPackages] = useState<SubscriptionPackage[]>([]);
  const [editingPackage, setEditingPackage] = useState<Partial<SubscriptionPackage> | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState({ show: false, title: '', message: '' });

  const [globalSettings, setGlobalSettings] = useState({
    reve_api_key: '',
    reve_secret_key: '',
    reve_caller_id: '',
    reve_client_id: '',
    reve_non_masking_id: '',
    automas_api_key: '',
    automas_masking_sender_id: '',
    automas_non_masking_sender_id: '',
    sms_provider_config: {
      reve: { masking_enabled: true, non_masking_enabled: true },
      automas: { masking_enabled: false, non_masking_enabled: false },
      primary: { masking: 'reve', non_masking: 'automas' },
      masking_rate: 0.55,
      non_masking_rate: 0.35
    } as SmsProviderConfig,
    bkash_number: '',
    nagad_number: '',
    support_number: '',
    sms_rate: 0.55,
    voice_rate: 0.45,
    manager_permissions: {} as any,
    global_update_active: false,
    global_update_message: '',
    global_update_version: 0
  });

  const [personalApiSettings, setPersonalApiSettings] = useState({
    reve_api_key: '',
    reve_secret_key: '',
    reve_client_id: '',
    reve_caller_id: ''
  });

  // Master Payment / EPS Gateway States
  const [paymentGateway, setPaymentGateway] = useState<PaymentGatewayConfig>({
    active_mode: 'semi_auto',
    eps_enabled: false,
    semi_auto_enabled: true,
    eps_environment: 'live',
    eps_configured: false
  });
  const [epsLiveCreds, setEpsLiveCreds] = useState({
    merchantId: '',
    storeId: '',
    userName: '',
    password: '',
    hashKey: '',
    hasPassword: false,
    hasHashKey: false,
    vaultReady: false,
    usingEnvVars: false
  });
  const [epsSandboxCreds, setEpsSandboxCreds] = useState({
    merchantId: '',
    storeId: '',
    userName: '',
    password: '',
    hashKey: '',
    hasPassword: false,
    hasHashKey: false,
    vaultReady: false,
    usingEnvVars: false,
    demoFallbackReady: true
  });
  const [loadingEpsConfig, setLoadingEpsConfig] = useState(false);
  const [epsConfigLoaded, setEpsConfigLoaded] = useState(false);
  const [epsConfigError, setEpsConfigError] = useState<string | null>(null);
  const [epsVaultDecryptFailed, setEpsVaultDecryptFailed] = useState(false);
  const [testingEps, setTestingEps] = useState(false);
  const [epsTestResult, setEpsTestResult] = useState<{ success: boolean; message: string; expireDate?: string | null } | null>(null);
  const [showEpsPassword, setShowEpsPassword] = useState(false);
  const [showEpsHashKey, setShowEpsHashKey] = useState(false);
  const [epsConfigExpanded, setEpsConfigExpanded] = useState(true);

  useEffect(() => {
    if (initialMadrasah) {
      setMadrasah(initialMadrasah);
    }
  }, [initialMadrasah]);

  useEffect(() => {
    if (madrasah) {
      setPersonalApiSettings({
        reve_api_key: madrasah.reve_api_key || '',
        reve_secret_key: madrasah.reve_secret_key || '',
        reve_client_id: madrasah.reve_client_id || '',
        reve_caller_id: madrasah.voice_sender_id || ''
      });
    }
  }, [madrasah]);

  // Voice Pending state
  const [isEditingPendingVoices, setIsEditingPendingVoices] = useState(false);
  const [pendingVoices, setPendingVoices] = useState<any[]>([]);
  const [loadingPendingVoices, setLoadingPendingVoices] = useState(false);
  const [allInstitutions, setAllInstitutions] = useState<any[]>([]);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [playbackSpeeds, setPlaybackSpeeds] = useState<{ [id: string]: number }>({});
  const [editingVoiceTitle, setEditingVoiceTitle] = useState<{ id: string; title: string } | null>(null);
  const [voiceDurations, setVoiceDurations] = useState<{ [id: string]: number }>({});
  const [voiceCurrentTimes, setVoiceCurrentTimes] = useState<{ [id: string]: number }>({});
  const [showNativeAudio, setShowNativeAudio] = useState<{ [id: string]: boolean }>({});
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  // Global Voice Templates state (Super Admin / Manager)
  const GLOBAL_VOICE_PRESET_CHIPS = [
    'উপস্থিতি ভয়েস',
    'অনুপস্থিতি ভয়েস',
    'মাসের শুরুতে বেতন তাগাদা',
    'বকেয়া বেতন রিমাইন্ডার',
    'বেতন আদায় কনফার্মেশন',
    'জরুরি অভিভাবক সভা',
    'পরীক্ষা ও ফলাফল ভয়েস',
  ];
  const [isManagingGlobalVoices, setIsManagingGlobalVoices] = useState(false);
  const [globalVoices, setGlobalVoices] = useState<any[]>([]);
  const [loadingGlobalVoices, setLoadingGlobalVoices] = useState(false);
  const [globalVoiceTitle, setGlobalVoiceTitle] = useState('');
  const [globalVoiceMode, setGlobalVoiceMode] = useState<'gsm' | 'internet_only'>('gsm');
  const [globalVoiceFile, setGlobalVoiceFile] = useState<File | null>(null);
  const [globalVoiceDuration, setGlobalVoiceDuration] = useState<number>(0);
  const [uploadingGlobalVoice, setUploadingGlobalVoice] = useState(false);
  const [editingGlobalVoice, setEditingGlobalVoice] = useState<{ id: string; title: string } | null>(null);
  const [savingGlobalVoiceTitle, setSavingGlobalVoiceTitle] = useState(false);
  const [deleteGlobalVoiceTarget, setDeleteGlobalVoiceTarget] = useState<any | null>(null);
  const [deletingGlobalVoice, setDeletingGlobalVoice] = useState(false);
  const globalVoiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isManagingMonthlyReminders, setIsManagingMonthlyReminders] = useState(false);
  const [unpaidMonthlyCount, setUnpaidMonthlyCount] = useState(0);

  const resolveAudioUrl = (v: any): string => {
    if (!v) return '';
    const raw = v.file_url || v.preview_url || v.previewUrl || v.url || v.audio_url || v.voice_url || v.media_url || v.path || '';
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return trimmed;
    }
    if (trimmed.startsWith('/') || trimmed.startsWith('voices/') || trimmed.startsWith('uploads/')) {
      const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      return `https://api.awajdigital.com${cleanPath}`;
    }
    return trimmed;
  };

  const formatAudioTime = (seconds: number): string => {
    if (!seconds || isNaN(seconds) || seconds < 0) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    [...pendingVoices, ...globalVoices].forEach((v) => {
      const audioUrl = resolveAudioUrl(v);
      if (v.id && audioUrl && !voiceDurations[v.id]) {
        const audio = new Audio(audioUrl);
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
            const realSecs = Math.round(audio.duration);
            if (realSecs > 0) {
              setVoiceDurations(prev => ({ ...prev, [v.id]: realSecs }));
            }
          }
        };
      }
    });
  }, [pendingVoices, globalVoices]);

  useEffect(() => {
    return () => {
      globalAudioPlayer.stop();
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!globalVoiceFile) {
      setGlobalVoiceDuration(0);
      return;
    }
    const objUrl = URL.createObjectURL(globalVoiceFile);
    const audio = new Audio(objUrl);
    audio.onloadedmetadata = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setGlobalVoiceDuration(Math.ceil(audio.duration));
      }
    };
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [globalVoiceFile]);

  const fetchGlobalVoices = async (forceRefresh = false) => {
    if (!isSuperAdmin && !isManager) return;
    if (
      !forceRefresh &&
      superAccountVoiceCache.globalVoices &&
      Date.now() - superAccountVoiceCache.lastFetched < SUPER_VOICE_CACHE_TTL
    ) {
      setGlobalVoices(superAccountVoiceCache.globalVoices);
      return;
    }
    setLoadingGlobalVoices(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/awaj?action=templates&only_global=true', { headers });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        if (Array.isArray(json.templates)) {
          superAccountVoiceCache.globalVoices = json.templates;
          superAccountVoiceCache.lastFetched = Date.now();
          setGlobalVoices(json.templates);
          return;
        }
      }
      const { data } = await supabase
        .from('voice_templates')
        .select('*')
        .is('institution_id', null)
        .order('created_at', { ascending: false });
      if (Array.isArray(data)) {
        const mapped = data.map((row: any) => ({ ...row, is_global: true }));
        superAccountVoiceCache.globalVoices = mapped;
        superAccountVoiceCache.lastFetched = Date.now();
        setGlobalVoices(mapped);
      }
    } catch (err) {
      console.error('Error fetching global voice templates:', err);
    } finally {
      setLoadingGlobalVoices(false);
    }
  };

  const handleUploadGlobalVoice = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTitle = globalVoiceTitle.trim();
    if (!cleanTitle || !globalVoiceFile) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Form',
        message: lang === 'bn' ? 'অনুগ্রহ করে ভয়েসের শিরোনাম দিন এবং একটি অডিও ফাইল নির্বাচন করুন।' : 'Please enter a voice title and select an audio file.'
      });
      return;
    }

    const validExts = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'webm', 'flac', 'mpeg', 'mp4'];
    const fileExt = (globalVoiceFile.name.split('.').pop() || '').toLowerCase();
    const isAudioMime = globalVoiceFile.type ? globalVoiceFile.type.startsWith('audio/') : false;
    if (!isAudioMime && !validExts.includes(fileExt)) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অবৈধ ফাইল' : 'Invalid Audio File',
        message: lang === 'bn' ? 'দয়া করে সঠিক অডিও ফাইল (.mp3, .wav, .ogg, .m4a, .aac) নির্বাচন করুন।' : 'Please choose a valid audio file (.mp3, .wav, .ogg, .m4a, .aac).'
      });
      return;
    }

    setUploadingGlobalVoice(true);
    try {
      const base64Audio = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error(lang === 'bn' ? 'অডিও ফাইল পড়তে সমস্যা হয়েছে' : 'Failed to read audio file'));
        reader.readAsDataURL(globalVoiceFile);
      });

      const encodedName = encodeURIComponent(cleanTitle);
      const headers = await getAuthHeaders({
        'Content-Type': 'application/json',
        'X-Voice-Name': encodedName
      });
      const res = await fetch(`/api/voices/upload?name=${encodedName}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          is_global: true,
          upload_mode: globalVoiceMode,
          name: cleanTitle,
          voice_name: cleanTitle,
          title: cleanTitle,
          audio_base64: base64Audio,
          filename: globalVoiceFile.name,
          duration: globalVoiceDuration > 0 ? globalVoiceDuration : undefined
        })
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resJson.error || resJson.message || (lang === 'bn' ? 'গ্লোবাল ভয়েস আপলোড ব্যর্থ হয়েছে' : 'Failed to upload global voice'));
      }

      if (resJson.voice_template) {
        setGlobalVoices(prev => {
          const next = [resJson.voice_template, ...prev.filter(v => v.id !== resJson.voice_template.id)];
          superAccountVoiceCache.globalVoices = next;
          superAccountVoiceCache.lastFetched = Date.now();
          return next;
        });
      } else {
        superAccountVoiceCache.lastFetched = 0;
        await fetchGlobalVoices(true);
      }

      setGlobalVoiceTitle('');
      setGlobalVoiceFile(null);
      setGlobalVoiceDuration(0);
      if (globalVoiceFileInputRef.current) {
        globalVoiceFileInputRef.current.value = '';
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফলভাবে প্রকাশিত' : 'Published Globally',
        message: lang === 'bn'
          ? 'রেডি ভয়েস টেমপ্লেটটি সফলভাবে আপলোড হয়েছে এবং সকল প্রতিষ্ঠানের একাউন্টে যুক্ত হয়েছে।'
          : 'Global voice template uploaded and is now active for all institutions.'
      });
      if (triggerRefresh) triggerRefresh();
    } catch (err: any) {
      console.error('Global voice upload error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'আপলোড ব্যর্থ' : 'Upload Failed',
        message: err.message || (lang === 'bn' ? 'গ্লোবাল ভয়েস আপলোড করা যায়নি।' : 'Could not upload global voice.')
      });
    } finally {
      setUploadingGlobalVoice(false);
    }
  };

  const handleSaveGlobalVoiceTitle = async () => {
    if (!editingGlobalVoice || !editingGlobalVoice.title.trim()) return;
    const cleanTitle = editingGlobalVoice.title.trim();
    setSavingGlobalVoiceTitle(true);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/awaj', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update_template',
          id: editingGlobalVoice.id,
          title: cleanTitle
        })
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resJson.error || (lang === 'bn' ? 'শিরোনাম আপডেট ব্যর্থ হয়েছে' : 'Failed to update title'));
      }
      setGlobalVoices(prev => {
        const next = prev.map(v => v.id === editingGlobalVoice.id ? { ...v, title: cleanTitle } : v);
        superAccountVoiceCache.globalVoices = next;
        superAccountVoiceCache.lastFetched = Date.now();
        return next;
      });
      setEditingGlobalVoice(null);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message || (lang === 'bn' ? 'শিরোনাম আপডেট করা যায়নি।' : 'Could not update title.')
      });
    } finally {
      setSavingGlobalVoiceTitle(false);
    }
  };

  const handleConfirmDeleteGlobalVoice = async () => {
    if (!deleteGlobalVoiceTarget) return;
    setDeletingGlobalVoice(true);
    try {
      const target = deleteGlobalVoiceTarget;
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (target.provider_voice_id) {
        await fetch(`/api/awaj/voices/${encodeURIComponent(String(target.provider_voice_id))}`, {
          method: 'DELETE',
          headers
        }).catch(() => {});
      }
      const res = await fetch('/api/awaj', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'delete_template',
          id: target.id
        })
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resJson.error || (lang === 'bn' ? 'ভয়েস ডিলিট করা যায়নি' : 'Failed to delete global voice'));
      }
      if (playingVoiceId === target.id) {
        if (activeAudioRef.current) {
          activeAudioRef.current.pause();
          activeAudioRef.current = null;
        }
        globalAudioPlayer.stop();
        setPlayingVoiceId(null);
      }
      setGlobalVoices(prev => {
        const next = prev.filter(v => v.id !== target.id);
        superAccountVoiceCache.globalVoices = next;
        superAccountVoiceCache.lastFetched = Date.now();
        return next;
      });
      setDeleteGlobalVoiceTarget(null);
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'ডিলিট সম্পন্ন' : 'Deleted',
        message: lang === 'bn' ? 'গ্লোবাল ভয়েস টেমপ্লেটটি সফলভাবে মুছে ফেলা হয়েছে।' : 'Global voice template deleted.'
      });
      if (triggerRefresh) triggerRefresh();
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message || (lang === 'bn' ? 'ডিলিট করতে সমস্যা হয়েছে।' : 'Could not delete template.')
      });
    } finally {
      setDeletingGlobalVoice(false);
    }
  };

  const fetchUnpaidMonthlyCount = async () => {
    try {
      const headers = await getAuthHeaders();
      const monthlyRes = await fetch('/api/system?action=get-subscription-reminder-config', {
        method: 'GET',
        headers,
      });
      if (monthlyRes.ok) {
        const mData = await monthlyRes.json();
        if (typeof mData?.unpaid_count === 'number') {
          setUnpaidMonthlyCount(mData.unpaid_count);
        }
      }
    } catch {
      // Ignore background badge count failures
    }
  };

  useEffect(() => {
    fetchGlobalSettings();
    fetchPackages();
    fetchPendingVoices();
    if (isSuperAdmin || isManager) {
      fetchGlobalVoices();
      fetchUnpaidMonthlyCount();
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin && !isManager) return;

    const channel = supabase
      .channel('super-admin-pending-voices')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'voice_templates',
          filter: 'admin_status=eq.pending',
        },
        () => {
          fetchPendingVoices({ silent: true });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'voice_templates',
        },
        (payload: any) => {
          const newStatus = payload?.new?.admin_status || payload?.new?.provider_status;
          const oldStatus = payload?.old?.admin_status || payload?.old?.provider_status;
          if (newStatus === 'pending' || oldStatus === 'pending') {
            fetchPendingVoices({ silent: true });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isSuperAdmin, isManager]);

  const fetchPendingVoices = async (options?: { silent?: boolean } | any) => {
    const isSilent = Boolean(options && typeof options === 'object' && options.silent === true);
    if (!isSilent) {
      setLoadingPendingVoices(true);
    }
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'get_pending_voices' })
        });
        if (res.ok) {
          const resData = await res.json();
          if (resData.institutions) setAllInstitutions(resData.institutions);
          if (Array.isArray(resData.voices)) {
            setPendingVoices(resData.voices);
            setLoadingPendingVoices(false);
            return;
          }
        }
      }

      const { data: insts } = await supabase.from('institutions').select('id, name');
      if (insts) setAllInstitutions(insts);

      const { data, error } = await supabase
        .from('voice_templates')
        .select('*')
        .or('admin_status.eq.pending,provider_status.eq.pending')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setPendingVoices(data || []);
    } catch (err) {
      console.error('Error fetching pending voices:', err);
    } finally {
      setLoadingPendingVoices(false);
    }
  };

  const handleApproveVoice = async (id: string) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error(lang === 'bn' ? 'সেশন পাওয়া যায়নি। পুনরায় লগইন করুন।' : 'No session found. Please re-login.');
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'approve_voice',
          id: id,
          voice_id: id
        })
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData.error || (lang === 'bn' ? 'অনুমোদন করতে ব্যর্থ হয়েছে' : 'Error approving voice'));
      }

      setPendingVoices(prev => prev.filter(v => v.id !== id));
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
      globalAudioPlayer.stop();
      setPlayingVoiceId(null);

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'অনুমোদিত' : 'Approved',
        message: lang === 'bn' ? 'ভয়েস মেসেজটি সফলভাবে অনুমোদন করা হয়েছে।' : 'Voice message approved successfully.'
      });
      if (triggerRefresh) triggerRefresh();
    } catch (err: any) {
      console.error('Voice approval error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message || (lang === 'bn' ? 'অনুমোদন করতে সমস্যা হয়েছে' : 'Error approving voice')
      });
    }
  };

  const handleRejectVoice = async (id: string) => {
    if (!confirm(lang === 'bn' ? 'আপনি কি এই ভয়েস বার্তাটি বাতিল করতে চান?' : 'Are you sure you want to reject this voice message?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error(lang === 'bn' ? 'সেশন পাওয়া যায়নি। পুনরায় লগইন করুন।' : 'No session found. Please re-login.');
      }

      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'reject_voice',
          id: id,
          voice_id: id
        })
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData.error || (lang === 'bn' ? 'বাতিল করতে ব্যর্থ হয়েছে' : 'Error rejecting voice'));
      }

      setPendingVoices(prev => prev.filter(v => v.id !== id));
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
      globalAudioPlayer.stop();
      setPlayingVoiceId(null);

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'বাতিল করা হয়েছে' : 'Rejected',
        message: lang === 'bn' ? 'ভয়েস মেসেজটি বাতিল করা হয়েছে।' : 'Voice message rejected.'
      });
      if (triggerRefresh) triggerRefresh();
    } catch (err: any) {
      console.error('Voice rejection error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message || (lang === 'bn' ? 'বাতিল করতে সমস্যা হয়েছে' : 'Error rejecting voice')
      });
    }
  };

  const togglePlayVoice = (id: string, rawUrl: string) => {
    const resolvedUrl = resolveAudioUrl({ file_url: rawUrl, url: rawUrl });
    if (!resolvedUrl) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অডিও পাওয়া যায়নি' : 'Audio Not Found',
        message: lang === 'bn' ? 'এই অডিও ফাইল পাওয়া যায়নি।' : 'No audio file found.'
      });
      return;
    }

    if (playingVoiceId === id) {
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
      }
      globalAudioPlayer.stop();
      setPlayingVoiceId(null);
      return;
    }

    // Stop currently playing audio
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    globalAudioPlayer.stop();

    const speed = playbackSpeeds[id] || 1.0;
    try {
      const audio = new Audio(resolvedUrl);
      activeAudioRef.current = audio;
      audio.playbackRate = speed;

      audio.onloadedmetadata = () => {
        if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
          setVoiceDurations(prev => ({ ...prev, [id]: Math.ceil(audio.duration) }));
        }
      };

      audio.ontimeupdate = () => {
        setVoiceCurrentTimes(prev => ({ ...prev, [id]: audio.currentTime }));
      };

      audio.onended = () => {
        setPlayingVoiceId(null);
        setVoiceCurrentTimes(prev => ({ ...prev, [id]: 0 }));
      };

      audio.onerror = (e) => {
        console.warn('HTML5 audio error on direct url, trying global fallback:', e);
        globalAudioPlayer.toggle(
          id,
          resolvedUrl,
          (isPlaying) => {
            setPlayingVoiceId(isPlaying ? id : null);
          },
          (err) => {
            console.error('All audio playback attempts failed:', err);
            setPlayingVoiceId(null);
            setStatusModal({
              show: true,
              type: 'error',
              title: lang === 'bn' ? 'প্লেব্যাক এরর' : 'Playback Error',
              message: lang === 'bn' ? 'অডিও প্লে করতে সমস্যা হচ্ছে। ফাইল ফরম্যাট বা ইউআরএল চেক করুন।' : 'Failed to play audio.'
            });
          }
        );
      };

      audio.play().then(() => {
        setPlayingVoiceId(id);
      }).catch((playErr) => {
        console.warn('Direct play() promise rejected, falling back to globalAudioPlayer:', playErr);
        globalAudioPlayer.toggle(
          id,
          resolvedUrl,
          (isPlaying) => {
            setPlayingVoiceId(isPlaying ? id : null);
          },
          (err) => {
            console.error('Fallback audio playback error:', err);
            setPlayingVoiceId(null);
            setStatusModal({
              show: true,
              type: 'error',
              title: lang === 'bn' ? 'প্লেব্যাক এরর' : 'Playback Error',
              message: lang === 'bn' ? 'অডিও প্লে করতে সমস্যা হচ্ছে। ফাইল ফরম্যাট বা ইউআরএল চেক করুন।' : 'Failed to play audio.'
            });
          }
        );
      });
    } catch (err: any) {
      console.error('Error starting audio playback:', err);
    }
  };

  const handleSeekVoice = (id: string, time: number) => {
    setVoiceCurrentTimes(prev => ({ ...prev, [id]: time }));
    if (playingVoiceId === id && activeAudioRef.current) {
      activeAudioRef.current.currentTime = time;
    }
  };

  const changeSpeed = (id: string, speed: number) => {
    const safeSpeed = Math.round(speed * 100) / 100;
    setPlaybackSpeeds(prev => ({ ...prev, [id]: safeSpeed }));
    if (playingVoiceId === id && activeAudioRef.current) {
      activeAudioRef.current.playbackRate = safeSpeed;
    }
  };

  const handleSaveVoiceTitle = async () => {
    if (!editingVoiceTitle || !editingVoiceTitle.title.trim()) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({
            action: 'update_voice_title',
            id: editingVoiceTitle.id,
            voice_id: editingVoiceTitle.id,
            title: editingVoiceTitle.title.trim()
          })
        });
        if (!res.ok) {
          const resData = await res.json().catch(() => ({}));
          throw new Error(resData.error || 'Failed to update title');
        }
      } else {
        const { error } = await supabase
          .from('voice_templates')
          .update({ title: editingVoiceTitle.title.trim() })
          .eq('id', editingVoiceTitle.id);

        if (error) throw error;
      }

      setPendingVoices(prev => prev.map(v => v.id === editingVoiceTitle.id ? { ...v, title: editingVoiceTitle.title.trim() } : v));
      setEditingVoiceTitle(null);
    } catch (err: any) {
      alert(err.message || 'Title update error');
    }
  };

  const fetchPackages = async () => {
    try {
      const { data, error } = await supabase
        .from('subscription_packages')
        .select('*')
        .order('sort_order', { ascending: true });
      
      if (error) throw error;
      if (data && data.length > 0) {
        setPackages(data);
      } else {
        const defaults = [
          { id: '1', name: 'স্টার্টার', rate: 0.50, features: ['এসএমএস'], sort_order: 1 },
          { id: '2', name: 'বেসিক', rate: 0.75, features: ['এসএমএস', 'ভয়েস কল'], sort_order: 2 },
          { id: '3', name: 'স্মার্ট', rate: 1.00, features: ['হাজিরা', 'এসএমএস', 'ভয়েস কল'], sort_order: 3 },
          { id: '4', name: 'একাডেমিক', rate: 1.00, features: ['পরীক্ষা', 'এসএমএস', 'ভয়েস কল'], sort_order: 4 },
          { id: '5', name: 'স্ট্যান্ডার্ড', rate: 1.50, features: ['হাজিরা', 'পরীক্ষা', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 5 },
          { id: '6', name: 'ফিনান্স', rate: 1.50, features: ['হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 6 },
          { id: '7', name: 'প্রফেশনাল', rate: 1.75, features: ['হাজিরা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 7 },
          { id: '8', name: 'এন্টারপ্রাইজ', rate: 2.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 8 },
          { id: '9', name: 'এন্টারপ্রাইজ প্লাস', rate: 2.50, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড'], sort_order: 9 },
          { id: '10', name: 'আলটিমেট', rate: 3.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড', 'ক্লাস রুটিন', 'অভিভাবক পোর্টাল', 'মেসেজ'], sort_order: 10 },
        ];
        setPackages(defaults as any);
      }
    } catch (err) {
      const defaults = [
        { id: '1', name: 'স্টার্টার', rate: 0.50, features: ['এসএমএস'], sort_order: 1 },
        { id: '2', name: 'বেসিক', rate: 0.75, features: ['এসএমএস', 'ভয়েস কল'], sort_order: 2 },
        { id: '3', name: 'স্মার্ট', rate: 1.00, features: ['হাজিরা', 'এসএমএস', 'ভয়েস কল'], sort_order: 3 },
        { id: '4', name: 'একাডেমিক', rate: 1.00, features: ['পরীক্ষা', 'এসএমএস', 'ভয়েস কল'], sort_order: 4 },
        { id: '5', name: 'স্ট্যান্ডার্ড', rate: 1.50, features: ['হাজিরা', 'পরীক্ষা', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 5 },
        { id: '6', name: 'ফিনান্স', rate: 1.50, features: ['হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 6 },
        { id: '7', name: 'প্রফেশনাল', rate: 1.75, features: ['হাজিরা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 7 },
        { id: '8', name: 'এন্টারপ্রাইজ', rate: 2.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন'], sort_order: 8 },
        { id: '9', name: 'এন্টারপ্রাইজ প্লাস', rate: 2.50, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'ক্লাস রুটিন', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড'], sort_order: 9 },
        { id: '10', name: 'আলটিমেট', rate: 3.00, features: ['হাজিরা', 'পরীক্ষা', 'হিসাব ও ফি', 'এসএমএস', 'ভয়েস কল', 'প্রত্যয়নপত্র', 'শিক্ষার্থীর ছবি', 'আইডি কার্ড', 'ক্লাস রুটিন', 'অভিভাবক পোর্টাল', 'মেসেজ'], sort_order: 10 },
      ];
      setPackages(defaults as any);
    }
  };

  const handleSavePackage = async () => {
    if (!editingPackage?.name || !editingPackage?.rate) return;
    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_package',
          id: editingPackage.id,
          name: editingPackage.name,
          rate: editingPackage.rate,
          features: editingPackage.features,
          sort_order: editingPackage.sort_order
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      setShowPackageForm(false);
      fetchPackages();
      if (onProfileUpdate) onProfileUpdate();
      if (triggerRefresh) triggerRefresh();
      setShowSuccessModal({ show: true, title: 'প্যাকেজ আপডেট', message: 'প্যাকেজ সফলভাবে সংরক্ষণ করা হয়েছে।' });
    } catch (err: any) { 
      console.error('Error saving package:', err);
      const errorMessage = err.message || 'Unknown error';
      setStatusModal({ 
        show: true, 
        type: 'error', 
        title: 'ত্রুটি', 
        message: `প্যাকেজ সেভ করা সম্ভব হয়নি। এরর: ${errorMessage}` 
      });
    } finally { setSaving(false); }
  };

  const handleDeletePackage = async (id: string) => {
    if (!confirm('আপনি কি এই প্যাকেজটি ডিলিট করতে চান?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'delete_package',
          id
        })
      });
      const result = await res.json();
      if (result.error) throw new Error(result.error);

      fetchPackages();
      if (onProfileUpdate) onProfileUpdate();
      if (triggerRefresh) triggerRefresh();
    } catch (err) {
      setPackages(packages.filter(p => p.id !== id));
    }
  };

  const fetchGlobalSettings = async () => {
    const settings = await smsApi.getGlobalSettings();
    setGlobalSettings({
      reve_api_key: settings.reve_api_key || '',
      reve_secret_key: settings.reve_secret_key || '',
      reve_caller_id: settings.reve_caller_id || '',
      reve_client_id: settings.reve_client_id || '',
      reve_non_masking_id: settings.reve_non_masking_id || '',
      automas_api_key: settings.automas_api_key || '',
      automas_masking_sender_id: settings.automas_masking_sender_id || '',
      automas_non_masking_sender_id: settings.automas_non_masking_sender_id || '',
      sms_provider_config: settings.sms_provider_config || {
        reve: { masking_enabled: true, non_masking_enabled: true },
        automas: { masking_enabled: false, non_masking_enabled: false },
        primary: { masking: 'reve', non_masking: 'reve' },
        masking_rate: 0.55,
        non_masking_rate: 0.35
      },
      bkash_number: settings.bkash_number || '',
      nagad_number: settings.nagad_number || '',
      support_number: settings.support_number || '',
      sms_rate: settings.sms_rate || 0.55,
      voice_rate: settings.voice_rate || 0.45,
      manager_permissions: settings.manager_permissions || {},
      global_update_active: settings.global_update_active || false,
      global_update_message: settings.global_update_message || '',
      global_update_version: settings.global_update_version || 0
    });
  };

  const handleSaveBulkSMS = async () => {
    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_system_settings',
          reve_api_key: (globalSettings.reve_api_key || '').trim(),
          reve_secret_key: (globalSettings.reve_secret_key || '').trim(),
          reve_caller_id: (globalSettings.reve_caller_id || '').trim(),
          reve_client_id: (globalSettings.reve_client_id || '').trim(),
          reve_non_masking_id: (globalSettings.reve_non_masking_id || '').trim(),
          automas_api_key: (globalSettings.automas_api_key || '').trim(),
          automas_masking_sender_id: (globalSettings.automas_masking_sender_id || '').trim(),
          automas_non_masking_sender_id: (globalSettings.automas_non_masking_sender_id || '').trim(),
          sms_provider_config: globalSettings.sms_provider_config,
          bkash_number: (globalSettings.bkash_number || '').trim(),
          nagad_number: (globalSettings.nagad_number || '').trim(),
          support_number: (globalSettings.support_number || '').trim(),
          sms_rate: Number(globalSettings.sms_rate),
          voice_rate: Number(globalSettings.voice_rate),
          manager_permissions: globalSettings.manager_permissions
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      setIsEditingBulkSMS(false);
      setShowSuccessModal({ show: true, title: 'Bulk SMS আপডেট', message: 'Bulk SMS ও রেট সেটিংস আপডেট হয়েছে।' });
      fetchGlobalSettings();
    } catch (err: any) { alert(err.message); } finally { setSaving(false); }
  };

  const handleSaveGlobalUpdate = async () => {
    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_system_settings',
          global_update_active: globalSettings.global_update_active,
          global_update_message: globalSettings.global_update_message,
          global_update_version: globalSettings.global_update_version
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      setIsEditingGlobalUpdate(false);
      setShowSuccessModal({ show: true, title: 'আপডেট সেটিংস', message: 'গ্লোবাল আপডেট সফলভাবে সেভ হয়েছে।' });
      fetchGlobalSettings();
    } catch (err: any) { alert(err.message); } finally { setSaving(false); }
  };

  const getFreshEpsAccessToken = async (): Promise<string> => {
    let { data: { session } } = await supabase.auth.getSession();
    if (session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.session) session = refreshed.session;
    }
    if (!session?.access_token) {
      throw new Error('সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।');
    }
    return session.access_token;
  };

  const fetchEpsAdminConfig = async () => {
    setLoadingEpsConfig(true);
    setEpsConfigError(null);
    setEpsTestResult(null);
    try {
      const accessToken = await getFreshEpsAccessToken();
      const res = await fetch('/api/eps', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        },
        body: JSON.stringify({ action: 'get_admin_config' })
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result?.error || 'EPS কনফিগারেশন লোড করা যায়নি।');
      }
      setEpsVaultDecryptFailed(Boolean(result.vaultDecryptFailed));
      setEpsConfigLoaded(true);
      if (result.payment_gateway) {
        setPaymentGateway({
          active_mode: result.payment_gateway.active_mode === 'eps_api' ? 'eps_api' : 'semi_auto',
          eps_enabled: result.payment_gateway.active_mode === 'eps_api',
          semi_auto_enabled: result.payment_gateway.active_mode !== 'eps_api',
          eps_environment: result.payment_gateway.eps_environment === 'sandbox' ? 'sandbox' : 'live',
          eps_configured: Boolean(result.payment_gateway.eps_configured)
        });
      }
      if (result.credentials?.live) {
        setEpsLiveCreds({
          merchantId: result.credentials.live.merchantId || '',
          storeId: result.credentials.live.storeId || '',
          userName: result.credentials.live.userName || '',
          password: '',
          hashKey: '',
          hasPassword: Boolean(result.credentials.live.hasPassword),
          hasHashKey: Boolean(result.credentials.live.hasHashKey),
          vaultReady: Boolean(result.credentials.live.vaultReady),
          usingEnvVars: Boolean(result.credentials.live.usingEnvVars)
        });
      }
      if (result.credentials?.sandbox) {
        setEpsSandboxCreds({
          merchantId: result.credentials.sandbox.merchantId || '',
          storeId: result.credentials.sandbox.storeId || '',
          userName: result.credentials.sandbox.userName || '',
          password: '',
          hashKey: '',
          hasPassword: Boolean(result.credentials.sandbox.hasPassword),
          hasHashKey: Boolean(result.credentials.sandbox.hasHashKey),
          vaultReady: Boolean(result.credentials.sandbox.vaultReady),
          usingEnvVars: Boolean(result.credentials.sandbox.usingEnvVars),
          demoFallbackReady: true
        });
      }
      setGlobalSettings(prev => ({
        ...prev,
        bkash_number: result.bkash_number ?? prev.bkash_number,
        nagad_number: result.nagad_number ?? prev.nagad_number,
        support_number: result.support_number ?? prev.support_number
      }));
    } catch (err: any) {
      console.error('Failed to fetch EPS admin config:', err);
      setEpsConfigLoaded(false);
      setEpsConfigError(err?.message || 'EPS কনফিগারেশন লোড করা যায়নি।');
    } finally {
      setLoadingEpsConfig(false);
    }
  };

  useEffect(() => {
    if (isEditingPayment && isSuperAdmin) {
      fetchEpsAdminConfig();
    }
  }, [isEditingPayment, isSuperAdmin]);

  const setActiveGatewayMode = (mode: 'eps_api' | 'semi_auto') => {
    setPaymentGateway(prev => ({
      ...prev,
      active_mode: mode,
      eps_enabled: mode === 'eps_api',
      semi_auto_enabled: mode === 'semi_auto'
    }));
  };

  const handleTestEpsConnection = async () => {
    setTestingEps(true);
    setEpsTestResult(null);
    try {
      const accessToken = await getFreshEpsAccessToken();
      const activeEnv = paymentGateway.eps_environment === 'sandbox' ? 'sandbox' : 'live';
      const activeForm = activeEnv === 'sandbox' ? epsSandboxCreds : epsLiveCreds;
      const res = await fetch('/api/eps', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          action: 'test_connection',
          environment: activeEnv,
          credentials: {
            merchantId: activeForm.merchantId,
            storeId: activeForm.storeId,
            userName: activeForm.userName,
            password: activeForm.password || undefined,
            hashKey: activeForm.hashKey || undefined
          }
        })
      });
      const result = await res.json();
      setEpsTestResult({
        success: Boolean(res.ok && result.success),
        message: result.message || result.error || (res.ok ? 'Connection successful' : 'Connection failed'),
        expireDate: result.expireDate || null
      });
    } catch (err: any) {
      setEpsTestResult({
        success: false,
        message: err?.message || 'EPS API কানেকশন টেস্ট ব্যর্থ হয়েছে।'
      });
    } finally {
      setTestingEps(false);
    }
  };

  const handleSavePayment = async () => {
    if (loadingEpsConfig) return;
    setSaving(true);
    try {
      const accessToken = await getFreshEpsAccessToken();
      const payload: Record<string, any> = {
        action: 'save_config',
        active_mode: paymentGateway.active_mode,
        eps_environment: paymentGateway.eps_environment,
        preserve_missing_credentials: true,
        bkash_number: (globalSettings.bkash_number || '').trim(),
        nagad_number: (globalSettings.nagad_number || '').trim(),
        support_number: (globalSettings.support_number || '').trim()
      };
      // Only send credential objects if existing config loaded cleanly, preventing accidental blank overwrites.
      if (epsConfigLoaded) {
        payload.live_credentials = {
          merchantId: epsLiveCreds.merchantId,
          storeId: epsLiveCreds.storeId,
          userName: epsLiveCreds.userName,
          password: epsLiveCreds.password || undefined,
          hashKey: epsLiveCreds.hashKey || undefined
        };
        payload.sandbox_credentials = {
          merchantId: epsSandboxCreds.merchantId,
          storeId: epsSandboxCreds.storeId,
          userName: epsSandboxCreds.userName,
          password: epsSandboxCreds.password || undefined,
          hashKey: epsSandboxCreds.hashKey || undefined
        };
      }
      const res = await fetch('/api/eps', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        },
        body: JSON.stringify(payload)
      });

      const result = await res.json();
      if (!res.ok || result.error || result.success === false) {
        throw new Error(result.error || 'পেমেন্ট সেটিংস সেভ করা যায়নি।');
      }

      setIsEditingPayment(false);
      setShowSuccessModal({ show: true, title: 'পেমেন্ট আপডেট', message: 'Master Payment ও গেটওয়ে সেটিংস সফলভাবে আপডেট হয়েছে।' });
      fetchGlobalSettings();
    } catch (err: any) {
      setStatusModal({ show: true, type: 'error', title: 'ত্রুটি', message: err?.message || 'সেটিংস সেভ করা যায়নি।' });
    } finally { setSaving(false); }
  };

  const handleSavePersonalApi = async () => {
    if (!madrasah?.id) return;
    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_institution',
          id: madrasah.id,
          reve_api_key: personalApiSettings.reve_api_key.trim(),
          reve_secret_key: personalApiSettings.reve_secret_key.trim(),
          reve_client_id: personalApiSettings.reve_client_id.trim(),
          voice_sender_id: personalApiSettings.reve_caller_id.trim()
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);
      
      setIsEditingPersonalApi(false);
      setShowSuccessModal({ 
        show: true, 
        title: 'এপিআই আপডেট', 
        message: 'আপনার ব্যক্তিগত এপিআই সেটিংস সফলভাবে আপডেট হয়েছে।' 
      });
      
      if (onProfileUpdate) onProfileUpdate();
      if (triggerRefresh) triggerRefresh();

    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleTheme = async () => {
    const currentTheme = madrasah?.theme || localStorage.getItem('super_admin_theme') || 'default';
    const newTheme = currentTheme === 'dark' ? 'default' : 'dark';
    localStorage.setItem('super_admin_theme', newTheme);
    setMadrasah(prev => prev ? { ...prev, theme: newTheme } : { id: 'super_admin', name: 'Super Admin', theme: newTheme } as any);
    if (onProfileUpdate) onProfileUpdate();
  };

  const handleSaveManagerPermissions = async () => {
    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_system_settings',
          manager_permissions: globalSettings.manager_permissions
        })
      });

      const result = await res.json();
      if (result.error) throw new Error(result.error);

      setIsEditingManagerPermissions(false);
      setShowSuccessModal({ show: true, title: 'ম্যানেজার পারমিশন', message: 'ম্যানেজারের গ্লোবাল পারমিশন সফলভাবে আপডেট হয়েছে।' });
      fetchGlobalSettings();
    } catch (err: any) { alert(err.message); } finally { setSaving(false); }
  };

  const [staff, setStaff] = useState<any[]>([]);
  const [showStaffForm, setShowStaffForm] = useState(false);
  const [newStaff, setNewStaff] = useState({ name: '', email: '', password: '', role: 'manager' as any });
  const [editingStaff, setEditingStaff] = useState<any | null>(null);
  const [isUpdatingStaff, setIsUpdatingStaff] = useState(false);
  const [showNewStaffPassword, setShowNewStaffPassword] = useState(false);
  const [showEditStaffPassword, setShowEditStaffPassword] = useState(false);

  const fetchStaff = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'get_staff' })
        });
        if (res.ok) {
          const result = await res.json();
          if (result.staff) {
            setStaff(result.staff);
            return;
          }
        }
      }

      // Fallback direct query
      const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').maybeSingle();
      let query = supabase.from('profiles').select('*').in('role', ['manager', 'super_admin']);
      if (sysInst?.id) {
        query = query.or(`institution_id.eq.${sysInst.id},role.eq.manager,role.eq.super_admin`);
      }
      const { data, error } = await query;
      if (error) throw error;
      setStaff(data || []);
    } catch (err) {
      console.error("Error fetching staff:", err);
    }
  };

  useEffect(() => {
    if (isEditingStaff) {
      fetchStaff();
    }
  }, [isEditingStaff]);

  const handleCreateStaff = async () => {
    const trimmedName = (newStaff.name || '').trim();
    const trimmedEmail = (newStaff.email || '').trim().toLowerCase();
    const trimmedPassword = (newStaff.password || '').trim();

    if (!trimmedName || !trimmedEmail || !trimmedPassword) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'তথ্য অসম্পূর্ণ',
        message: 'নাম, ইমেইল এবং পাসওয়ার্ড আবশ্যক।'
      });
      return;
    }

    if (trimmedPassword.length < 6) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'দুর্বল পাসওয়ার্ড',
        message: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
      });
      return;
    }

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'create_staff',
          name: trimmedName,
          email: trimmedEmail,
          password: trimmedPassword,
          role: newStaff.role
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.error) throw new Error(result.error || 'স্টাফ তৈরি করা যায়নি।');

      setShowStaffForm(false);
      setNewStaff({ name: '', email: '', password: '', role: 'manager' });
      fetchStaff();
      setStatusModal({
        show: true,
        type: 'success',
        title: 'স্টাফ তৈরি সফল',
        message: `নতুন স্টাফ (${trimmedName}) সফলভাবে তৈরি হয়েছে। লগইন ইমেইল: ${trimmedEmail}`
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'স্টাফ তৈরি করা যায়নি।'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStaff = async () => {
    if (!editingStaff) return;

    if (editingStaff.password && editingStaff.password.trim().length > 0 && editingStaff.password.trim().length < 6) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'দুর্বল পাসওয়ার্ড',
        message: 'পাসওয়ার্ড পরিবর্তন করতে চাইলে কমপক্ষে ৬ অক্ষরের হতে হবে।'
      });
      return;
    }
    
    setIsUpdatingStaff(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_staff',
          id: editingStaff.id,
          name: (editingStaff.full_name || '').trim(),
          role: editingStaff.role,
          permissions: editingStaff.permissions,
          is_active: editingStaff.is_active,
          password: editingStaff.password ? editingStaff.password.trim() : undefined
        })
      });

      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to update staff');

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: editingStaff.password?.trim()
          ? 'ম্যানেজার তথ্য ও পাসওয়ার্ড সফলভাবে আপডেট করা হয়েছে।'
          : 'ম্যানেজার তথ্য সফলভাবে আপডেট করা হয়েছে।'
      });
      setEditingStaff(null);
      fetchStaff();
    } catch (err: any) {
      console.error('Error updating staff:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'আপডেট করা সম্ভব হয়নি।'
      });
    } finally {
      setIsUpdatingStaff(false);
    }
  };

  const handleDeleteStaff = async (id: string) => {
    if (!confirm('আপনি কি এই স্টাফ মেম্বারকে ডিলিট করতে চান?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'delete_staff',
          id
        })
      });

      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to delete staff');

      fetchStaff();
      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'স্টাফ মেম্বার সফলভাবে ডিলিট করা হয়েছে।'
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'ডিলিট করতে সমস্যা হয়েছে।'
      });
    }
  };

  // Marketer Management States & Handlers
  const [isEditingMarketers, setIsEditingMarketers] = useState(false);
  const [marketers, setMarketers] = useState<any[]>([]);
  const [showMarketerForm, setShowMarketerForm] = useState(false);
  const [newMarketer, setNewMarketer] = useState({
    name: '',
    mobile: '',
    email: '',
    password: '',
    commission_rate: '30',
    base_deduction: '100'
  });
  const [editingMarketer, setEditingMarketer] = useState<any | null>(null);
  const [isUpdatingMarketer, setIsUpdatingMarketer] = useState(false);
  const [showNewMarketerPassword, setShowNewMarketerPassword] = useState(false);
  const [showEditMarketerPassword, setShowEditMarketerPassword] = useState(false);

  const fetchMarketers = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'get_marketers' })
        });
        if (res.ok) {
          const result = await res.json();
          if (result.marketers) {
            setMarketers(result.marketers);
            return;
          }
        }
      }

      // Fallback direct query
      const [profilesRes, instsRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('role', 'marketer').order('created_at', { ascending: false }),
        supabase.from('institutions').select('id, config_json').eq('is_super_admin', false)
      ]);
      const countMap = new Map<string, number>();
      (instsRes.data || []).forEach((inst: any) => {
        let cfg = inst.config_json;
        if (typeof cfg === 'string') {
          try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
        }
        const mId = cfg?.marketer_id;
        if (mId) countMap.set(mId, (countMap.get(mId) || 0) + 1);
      });
      setMarketers((profilesRes.data || []).map((p: any) => ({
        ...p,
        mobile: p.permissions?.mobile || '',
        commission_rate: Number(p.permissions?.commission_rate ?? 30),
        base_deduction: Number(p.permissions?.base_deduction ?? 100),
        assigned_count: countMap.get(p.id) || 0,
        month_collection: 0,
        month_commission: 0,
        total_collection: 0,
        total_commission: 0
      })));
    } catch (err) {
      console.error('Error fetching marketers:', err);
    }
  };

  useEffect(() => {
    if (isEditingMarketers) {
      fetchMarketers();
    }
  }, [isEditingMarketers]);

  const handleCreateMarketer = async () => {
    const trimmedName = (newMarketer.name || '').trim();
    const trimmedMobile = (newMarketer.mobile || '').trim();
    const trimmedEmail = (newMarketer.email || '').trim().toLowerCase();
    const trimmedPassword = (newMarketer.password || '').trim();
    const parsedCommissionRate = Math.min(100, Math.max(0, Number(newMarketer.commission_rate) || 0));
    const parsedBaseDeduction = Math.max(0, Number(newMarketer.base_deduction ?? 100));

    if (!trimmedName || !trimmedEmail || !trimmedPassword) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'তথ্য অসম্পূর্ণ',
        message: 'মার্কেটারের নাম, ইমেইল এবং পাসওয়ার্ড আবশ্যক।'
      });
      return;
    }

    if (trimmedPassword.length < 6) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'দুর্বল পাসওয়ার্ড',
        message: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
      });
      return;
    }

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'create_staff',
          name: trimmedName,
          mobile: trimmedMobile,
          email: trimmedEmail,
          password: trimmedPassword,
          role: 'marketer',
          commission_rate: parsedCommissionRate,
          base_deduction: parsedBaseDeduction,
          permissions: {
            mobile: trimmedMobile,
            commission_rate: parsedCommissionRate,
            base_deduction: parsedBaseDeduction
          }
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.error) throw new Error(result.error || 'মার্কেটার তৈরি করা যায়নি।');

      setShowMarketerForm(false);
      setNewMarketer({ name: '', mobile: '', email: '', password: '', commission_rate: '30', base_deduction: '100' });
      fetchMarketers();
      setStatusModal({
        show: true,
        type: 'success',
        title: 'মার্কেটার তৈরি সফল',
        message: `নতুন মার্কেটার (${trimmedName}) সফলভাবে তৈরি হয়েছে। কমিশন রেট: ${parsedCommissionRate}% (সফটওয়্যার ফি কর্তন: ৳${parsedBaseDeduction})`
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'মার্কেটার তৈরি করা যায়নি।'
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateMarketer = async () => {
    if (!editingMarketer) return;

    if (editingMarketer.password && editingMarketer.password.trim().length > 0 && editingMarketer.password.trim().length < 6) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'দুর্বল পাসওয়ার্ড',
        message: 'পাসওয়ার্ড পরিবর্তন করতে চাইলে কমপক্ষে ৬ অক্ষরের হতে হবে।'
      });
      return;
    }

    const parsedCommissionRate = Math.min(100, Math.max(0, Number(editingMarketer.commission_rate ?? editingMarketer.permissions?.commission_rate ?? 30)));
    const parsedBaseDeduction = Math.max(0, Number(editingMarketer.base_deduction ?? editingMarketer.permissions?.base_deduction ?? 100));

    setIsUpdatingMarketer(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'update_staff',
          id: editingMarketer.id,
          name: (editingMarketer.full_name || '').trim(),
          mobile: (editingMarketer.mobile || '').trim(),
          role: 'marketer',
          commission_rate: parsedCommissionRate,
          base_deduction: parsedBaseDeduction,
          permissions: {
            ...(editingMarketer.permissions || {}),
            mobile: (editingMarketer.mobile || '').trim(),
            commission_rate: parsedCommissionRate,
            base_deduction: parsedBaseDeduction
          },
          is_active: editingMarketer.is_active,
          password: editingMarketer.password ? editingMarketer.password.trim() : undefined
        })
      });

      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to update marketer');

      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: editingMarketer.password?.trim()
          ? `মার্কেটারের তথ্য, পাসওয়ার্ড ও কমিশন সেটিং (${parsedCommissionRate}%) সফলভাবে আপডেট করা হয়েছে।`
          : `মার্কেটারের তথ্য ও কমিশন সেটিং (${parsedCommissionRate}%) সফলভাবে আপডেট করা হয়েছে।`
      });
      setEditingMarketer(null);
      fetchMarketers();
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'আপডেট করা সম্ভব হয়নি।'
      });
    } finally {
      setIsUpdatingMarketer(false);
    }
  };

  const handleDeleteMarketer = async (id: string) => {
    if (!confirm('আপনি কি এই মার্কেটার অ্যাকাউন্টটি ডিলিট করতে চান?')) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({
          action: 'delete_staff',
          id
        })
      });

      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || 'Failed to delete marketer');

      fetchMarketers();
      setStatusModal({
        show: true,
        type: 'success',
        title: 'সফল',
        message: 'মার্কেটার অ্যাকাউন্ট সফলভাবে ডিলিট করা হয়েছে।'
      });
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'ব্যর্থ',
        message: err.message || 'ডিলিট করতে সমস্যা হয়েছে।'
      });
    }
  };

  const toggleManagerPermission = (perm: string) => {
    setGlobalSettings(prev => ({
      ...prev,
      manager_permissions: {
        ...prev.manager_permissions,
        [perm]: !prev.manager_permissions[perm]
      }
    }));
  };

  const displayName = lang === 'bn' ? 'সুপার অ্যাডমিন' : 'Super Admin';

  return (
    <div className="space-y-8 animate-in fade-in duration-700 pb-36 relative z-10">
      <div className="relative pt-20 px-1">
        <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} rounded-[4rem] p-6 sm:p-10 pt-28 md:pt-36 shadow-bubble border relative text-center`}>
          <div className="absolute inset-0 overflow-hidden rounded-[4rem]">
            <div className="absolute top-0 left-0 w-full h-32 bg-gradient-to-br from-blue-600 to-indigo-700 opacity-[0.03]" />
          </div>
          <div className="absolute -top-16 left-1/2 -translate-x-1/2 z-20">
            <div className="relative group">
              <div className={`w-40 h-40 p-4 rounded-full shadow-bubble border-[12px] flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-900' : 'bg-white border-slate-50'}`}>
                <div className={`w-full h-full rounded-full flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400' : 'bg-blue-50 text-[#2563EB]'}`}><UserIcon size={70} strokeWidth={1.5} /></div>
              </div>
            </div>
          </div>
          <div className="space-y-6 mt-4">
             <div className="space-y-1">
               <div className="px-4 pb-3">
                 <h2 className={`text-[22px] sm:text-[32px] font-black font-noto tracking-tight leading-tight break-words whitespace-normal ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{displayName}</h2>
               </div>
               <p className="text-slate-400 font-bold text-sm uppercase tracking-widest">System Controller</p>
             </div>
          </div>
        </div>
      </div>

      {(isSuperAdmin || isManager) && (
        <div className="mx-1">
          <GatewayBalancesCard theme={madrasah?.theme} lang={lang} />
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mx-1">
        <button 
          onClick={() => {
            fetchPendingVoices();
            setIsEditingPendingVoices(true);
          }}
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 relative ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          {pendingVoices.length > 0 && (
            <span className="absolute top-4 right-4 bg-amber-500 text-white font-black text-[10px] px-2.5 py-0.5 rounded-full shadow-sm animate-pulse font-mono">
              {pendingVoices.length}
            </span>
          )}
          <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Mic size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ভয়েস পেন্ডিং' : 'Voice Pending'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Pending Approvals</p>
          </div>
        </button>

        {(isSuperAdmin || isManager) && (
          <button 
            onClick={() => {
              fetchGlobalVoices();
              setIsManagingGlobalVoices(true);
            }}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 relative ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            {globalVoices.length > 0 && (
              <span className="absolute top-4 right-4 bg-blue-600 text-white font-black text-[10px] px-2.5 py-0.5 rounded-full shadow-sm tabular-nums">
                {globalVoices.length}
              </span>
            )}
            <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <Volume2 size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                {lang === 'bn' ? 'সবার জন্য ভয়েস টেমপ্লেট' : 'Global Voice Templates'}
              </h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Global Ready Voices</p>
            </div>
          </button>
        )}

        <button 
          onClick={() => setView('admin-panel')} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Building2 size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'প্রতিষ্ঠান তালিকা' : 'Institutions List'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Manage Schools</p>
          </div>
        </button>

        <button 
          onClick={() => setView('admin-dashboard')} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <BarChart3 size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ড্যাশবোর্ড ও রিপোর্ট' : 'Dashboard & Reports'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Analytics Hub</p>
          </div>
        </button>

        <button 
          onClick={() => setView('admin-tutorials')} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-red-50 text-red-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Play size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'টিউটোরিয়াল ম্যানেজ' : 'Manage Tutorials'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Video Guides</p>
          </div>
        </button>

        <button 
          onClick={() => setIsEditingGlobalUpdate(true)} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-orange-50 text-orange-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Globe size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'গ্লোবাল আপডেট' : 'Global Update'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Pop-up Control</p>
          </div>
        </button>

        <button 
          onClick={() => setView('academic-calendar')} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-purple-50 text-purple-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Calendar size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'একাডেমিক ক্যালেন্ডার' : 'Academic Calendar'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Events & Holidays</p>
          </div>
        </button>

        <button 
          onClick={() => setIsEditingBulkSMS(true)} 
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <Sliders size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'রেট ম্যানেজমেন্ট' : 'Rates Management'}</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Communication Rates</p>
          </div>
        </button>

        <button 
          onClick={() => setIsEditingBulkSMS(true)}
          className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
        >
          <div className="w-14 h-14 bg-blue-50 text-[#2563EB] rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
            <LayoutDashboard size={24} />
          </div>
          <div>
            <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>Bulk SMS</h5>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Master Gateway</p>
          </div>
        </button>

        {(isSuperAdmin || isManager) && (
          <button 
            onClick={() => setIsManagingMonthlyReminders(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 relative ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            {unpaidMonthlyCount > 0 && (
              <span className="absolute top-4 right-4 bg-rose-600 text-white font-black text-[10px] px-2.5 py-0.5 rounded-full shadow-sm tabular-nums">
                {unpaidMonthlyCount}
              </span>
            )}
            <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <PhoneCall size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                {lang === 'bn' ? 'পেমেন্ট রিমাইন্ডার (১৫ তারিখ)' : '15th Billing Reminders'}
              </h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">SMS · Voice · Banner</p>
            </div>
          </button>
        )}
        
        {isSuperAdmin && (
          <button 
            onClick={() => setIsEditingManagerPermissions(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            <div className="w-14 h-14 bg-blue-50 text-[#2563EB] rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <Shield size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ম্যানেজার পারমিশন' : 'Manager Permissions'}</h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Global Role Config</p>
            </div>
          </button>
        )}

        {isSuperAdmin && (
          <button 
            onClick={() => setIsEditingStaff(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <Users2 size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'স্টাফ ম্যানেজমেন্ট' : 'Staff Management'}</h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Manage Managers</p>
            </div>
          </button>
        )}

        {isSuperAdmin && (
          <button 
            onClick={() => setIsEditingMarketers(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <Users2 size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'মার্কেটার ব্যবস্থাপনা' : 'Marketer Management'}</h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Manage Marketers</p>
            </div>
          </button>
        )}

        {isSuperAdmin && (
          <button 
            onClick={() => setIsEditingPackages(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <Package size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'প্যাকেজসমূহ' : 'Packages'}</h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Subscription Plans</p>
            </div>
          </button>
        )}

        {isSuperAdmin && (
          <button 
            onClick={() => setIsEditingPersonalApi(true)}
            className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
          >
            <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <ShieldCheck size={24} />
            </div>
            <div>
              <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'এপিআই সিকিউরিটি' : 'API Security'}</h5>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Personal Gateway</p>
            </div>
          </button>
        )}

        {isSuperAdmin && (() => {
          const pgCfg = globalSettings.sms_provider_config?.payment_gateway;
          const isEpsActive = pgCfg?.active_mode === 'eps_api';
          const isEpsSandbox = pgCfg?.eps_environment === 'sandbox';
          return (
            <button 
              onClick={() => setIsEditingPayment(true)}
              className={`p-6 rounded-[2.5rem] border shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center gap-3 group active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}
            >
              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform ${
                isEpsActive
                  ? (isEpsSandbox ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600')
                  : 'bg-indigo-50 text-indigo-600'
              }`}>
                <CreditCard size={24} />
              </div>
              <div className="space-y-1.5">
                <h5 className={`text-sm font-black font-noto leading-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>Master Payment</h5>
                {isEpsActive ? (
                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black font-noto border ${
                    isEpsSandbox
                      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                  }`}>
                    {isEpsSandbox ? 'EPS API (SANDBOX)' : 'EPS API (LIVE) সক্রিয়'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black font-noto bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800 max-w-full truncate">
                    সেমি-অটো সক্রিয় • {globalSettings.bkash_number || 'N/A'}
                  </span>
                )}
              </div>
            </button>
          );
        })()}


        <div className={`col-span-2 p-6 rounded-[3rem] border shadow-sm flex items-center justify-between gap-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center">
              <Languages size={24} />
            </div>
            <div className="text-left">
              <h5 className={`text-base font-black font-noto leading-none ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{t('language', lang)}</h5>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1.5">{t('change_lang', lang)}</p>
            </div>
          </div>
          <div className={`flex p-1 rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
            <button onClick={() => setLang('bn')} className={`px-4 py-2.5 rounded-xl text-[10px] font-black transition-all ${lang === 'bn' ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400 shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>বাংলা</button>
            <button onClick={() => setLang('en')} className={`px-4 py-2.5 rounded-xl text-[10px] font-black transition-all ${lang === 'en' ? (madrasah?.theme === 'dark' ? 'bg-slate-700 text-blue-400 shadow-sm' : 'bg-white text-[#2563EB] shadow-sm') : 'text-slate-400'}`}>ENG</button>
          </div>
        </div>

        <div className={`col-span-2 p-6 rounded-[3rem] border shadow-sm flex items-center justify-between gap-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
          <div className="flex items-center gap-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-indigo-900 text-indigo-300' : 'bg-blue-50 text-[#2563EB]'}`}>
              {madrasah?.theme === 'dark' ? <Moon size={24} /> : <Sun size={24} />}
            </div>
            <div className="text-left">
              <h5 className={`text-base font-black font-noto leading-none ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ডার্ক মোড' : 'Dark Mode'}</h5>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1.5">{lang === 'bn' ? 'চোখের আরামের জন্য' : 'For eye comfort'}</p>
            </div>
          </div>
          <button onClick={toggleTheme} className={`w-14 h-8 rounded-full relative transition-all duration-300 ${madrasah?.theme === 'dark' ? 'bg-indigo-600' : 'bg-slate-200'}`}>
            <div className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-md transition-all duration-300 ${madrasah?.theme === 'dark' ? 'left-7' : 'left-1'}`} />
          </button>
        </div>

        <button 
          onClick={onLogout} 
          className={`col-span-2 p-6 rounded-[3rem] border shadow-sm flex items-center justify-between group active:scale-[0.98] transition-all ${madrasah?.theme === 'dark' ? 'bg-red-900/20 border-red-900/30' : 'bg-red-50/50 border-red-100'}`}
        >
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform">
              <LogOut size={24} />
            </div>
            <div className="text-left">
              <h5 className={`text-base font-black font-noto leading-none ${madrasah?.theme === 'dark' ? 'text-red-400' : 'text-red-600'}`}>{t('logout', lang)}</h5>
              <p className="text-[10px] font-bold text-red-300 uppercase tracking-widest mt-1.5">{t('logout_system', lang)}</p>
            </div>
          </div>
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-red-900/50' : 'bg-white text-red-200'}`}>
            <ChevronRight size={20} />
          </div>
        </button>
      </div>

      {isEditingManagerPermissions && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-xl rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[85vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-400 border-blue-900/50' : 'bg-blue-50 text-blue-600 border-blue-100'}`}><Shield size={20} strokeWidth={2.5} /></div>
                       <div><h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'ম্যানেজার পারমিশন' : 'Manager Permissions'}</h3><p className="text-[7px] font-black text-slate-400 uppercase tracking-[0.2em]">Global Role Config</p></div>
                    </div>
                    <button onClick={() => setIsEditingManagerPermissions(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}><X size={18} /></button>
                 </div>
              </div>
              <div className="px-6 pb-8 space-y-6 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 <div className="p-5 rounded-[2rem] border space-y-4 bg-amber-50/50 border-amber-100 dark:bg-amber-900/10 dark:border-amber-900/30">
                    <p className="text-[11px] font-bold text-amber-700 dark:text-amber-400 leading-relaxed">
                      {lang === 'bn' 
                        ? 'এখানে আপনি সিস্টেমের "ম্যানেজার" রোলের জন্য গ্লোবাল পারমিশন সেট করতে পারবেন। আপনি যা সিলেক্ট করবেন, সকল মাদ্রাসার ম্যানেজাররা সেই পারমিশনগুলো পাবেন।' 
                        : 'Here you can set global permissions for the "Manager" role in the system. Managers of all institutions will inherit these permissions.'}
                    </p>
                 </div>

                 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { id: 'institutions', label: lang === 'bn' ? 'প্রতিষ্ঠান ম্যানেজ (নতুন প্রতিষ্ঠান এড)' : 'Manage Institutions (Add New)' },
                      { id: 'institution_info', label: lang === 'bn' ? 'প্রতিষ্ঠান তথ্য' : 'Institution Info' },
                      { id: 'api_security', label: lang === 'bn' ? 'এপিআই সিকিউরিটি' : 'API Security' },
                      { id: 'permissions', label: lang === 'bn' ? 'পারমিশন' : 'Permissions' },
                      { id: 'subscription', label: lang === 'bn' ? 'সাবস্ক্রিপশন' : 'Subscription' },
                      { id: 'history', label: lang === 'bn' ? 'ইতিহাস' : 'History' },
                      { id: 'payment', label: lang === 'bn' ? 'পেমেন্ট' : 'Payment' },
                      { id: 'contact', label: lang === 'bn' ? 'যোগাযোগ' : 'Contact' },
                      { id: 'tutorials', label: lang === 'bn' ? 'টিউটোরিয়াল ম্যানেজ' : 'Manage Tutorials' },
                      { id: 'voice_dashboard', label: lang === 'bn' ? 'ভয়েস ড্যাশবোর্ড / গেটওয়ে' : 'Voice Dashboard / Gateway' },
                      { id: 'can_use_voice_call', label: lang === 'bn' ? 'ভয়েস ব্রডকাস্ট / কল' : 'Voice Broadcast / Call' },
                      { id: 'packages', label: lang === 'bn' ? 'প্যাকেজসমূহ' : 'Packages' },
                      { id: 'read_only', label: lang === 'bn' ? 'রিড-অনলি মোড (শুধু দেখার এক্সেস)' : 'Read-Only Mode (View Only)' }
                    ].map((perm) => (
                      <button
                        key={perm.id}
                        onClick={() => toggleManagerPermission(perm.id)}
                        className={`flex items-center justify-between p-4 rounded-2xl border transition-all active:scale-95 ${
                          globalSettings.manager_permissions?.[perm.id]
                            ? 'bg-blue-50 border-blue-200 text-[#2563EB]'
                            : 'bg-slate-50 border-slate-100 text-slate-500 hover:border-slate-200'
                        }`}
                      >
                        <span className="text-xs font-black font-noto">{perm.label}</span>
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                          globalSettings.manager_permissions?.[perm.id] ? 'bg-blue-500 border-blue-500 text-white' : 'border-slate-300'
                        }`}>
                          {globalSettings.manager_permissions?.[perm.id] && <CheckCircle2 size={12} />}
                        </div>
                      </button>
                    ))}
                 </div>

                 <button onClick={handleSaveManagerPermissions} disabled={saving} className="relative w-full h-16 bg-[#2563EB] text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[13px] uppercase tracking-[0.25em] mt-2">
                    {saving ? <Loader2 className="animate-spin" size={22} /> : <>Update Manager Access</>}
                 </button>
              </div>
           </div>
        </div>,
        document.body
      )}

      {/* Staff Management Modal */}
      {isEditingStaff && createPortal(
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[9999] flex items-center justify-center p-4">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-2xl rounded-[3rem] shadow-2xl border overflow-hidden flex flex-col max-h-[90vh]`}>
            <div className={`p-8 border-b flex items-center justify-between shrink-0 ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-50'}`}>
              <div>
                <h3 className={`text-2xl font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#2E0B5E]'}`}>
                  {lang === 'bn' ? 'স্টাফ ম্যানেজমেন্ট' : 'Staff Management'}
                </h3>
                <p className="text-xs font-bold text-slate-400 mt-1 uppercase tracking-widest">Manage Global Managers</p>
              </div>
              <button onClick={() => setIsEditingStaff(false)} className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}>
                <X size={24} />
              </button>
            </div>

            <div className="p-8 overflow-y-auto flex-1 space-y-6">
              <div className="flex justify-between items-center">
                <h4 className={`font-bold font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                  {lang === 'bn' ? 'স্টাফ মেম্বার তালিকা' : 'Staff List'} ({staff.length})
                </h4>
                <button 
                  onClick={() => setShowStaffForm(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-[#2563EB] text-white rounded-xl text-sm font-bold active:scale-95 transition-all"
                >
                  <UserPlus size={18} />
                  {lang === 'bn' ? 'নতুন স্টাফ' : 'New Staff'}
                </button>
              </div>

              <div className="space-y-3">
                {staff.map(s => (
                  <div key={s.id} className={`p-4 rounded-2xl border flex items-center justify-between ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center font-bold text-lg shrink-0">
                        {s.full_name?.charAt(0) || 'M'}
                      </div>
                      <div className="min-w-0">
                        <h5 className={`font-bold font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{s.full_name}</h5>
                        {s.email && (
                          <p className="text-[11px] font-mono text-slate-400 font-semibold truncate mt-0.5">{s.email}</p>
                        )}
                        <div className="flex items-center gap-2 mt-1">
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${s.role === 'super_admin' ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                            {s.role}
                          </span>
                          {s.permissions?.read_only && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 flex items-center gap-1">
                              <Eye size={10} /> {lang === 'bn' ? 'রিড-অনলি' : 'Read Only'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button 
                        onClick={() => {
                          setEditingStaff({ ...s, password: '' });
                          setShowEditStaffPassword(false);
                        }}
                        title={lang === 'bn' ? 'এডিট ও পাসওয়ার্ড পরিবর্তন' : 'Edit & Change Password'}
                        className="p-2 text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-xl transition-all active:scale-95"
                      >
                        <Edit2 size={18} />
                      </button>
                      <button 
                        onClick={() => handleDeleteStaff(s.id)}
                        title={lang === 'bn' ? 'ডিলিট করুন' : 'Delete'}
                        className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-xl transition-all active:scale-95"
                      >
                        <Trash size={18} />
                      </button>
                    </div>
                  </div>
                ))}
                {staff.length === 0 && (
                  <div className="text-center py-12 text-slate-400 font-noto">
                    কোনো স্টাফ মেম্বার পাওয়া যায়নি
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Edit Staff Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
          <div 
            className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm animate-in fade-in duration-300"
            onClick={() => !isUpdatingStaff && setEditingStaff(null)}
          />
          <div className={`relative w-full max-w-2xl max-h-[90vh] overflow-y-auto ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-[2.5rem] shadow-2xl p-8 animate-in zoom-in-95 slide-in-from-bottom-10 duration-300`}>
            <div className="flex items-center justify-between mb-8">
              <div className="space-y-1">
                <h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                  {lang === 'bn' ? 'ম্যানেজার তথ্য ও পাসওয়ার্ড এডিট' : 'Edit Manager & Password'}
                </h3>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">
                  {lang === 'bn' ? 'পারমিশন এবং পাসওয়ার্ড পরিবর্তন করুন' : 'Update permissions and credentials'}
                </p>
              </div>
              <button 
                onClick={() => setEditingStaff(null)}
                className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-8">
              {/* Basic Info */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Full Name</label>
                  <input 
                    type="text" 
                    className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900'} border rounded-2xl px-5 font-black text-sm outline-none focus:border-blue-500 transition-all`}
                    value={editingStaff.full_name || ''}
                    onChange={e => setEditingStaff({...editingStaff, full_name: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">Role</label>
                  <select 
                    className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-slate-900'} border rounded-2xl px-5 font-black text-sm outline-none focus:border-blue-500 transition-all`}
                    value={editingStaff.role}
                    onChange={e => setEditingStaff({...editingStaff, role: e.target.value as any})}
                  >
                    <option value="manager">Manager</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
              </div>

              {/* Email & Password Change Field */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 flex justify-between items-center">
                    <span>{lang === 'bn' ? 'লগইন ইমেইল (Login Email)' : 'Login Email'}</span>
                    <span className="text-[9px] text-slate-400 lowercase bg-slate-200 dark:bg-slate-800 px-2 py-0.5 rounded-full">read-only</span>
                  </label>
                  <input 
                    type="text" 
                    readOnly
                    disabled
                    className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/30 border-slate-800 text-slate-400' : 'bg-slate-100/80 border-slate-200 text-slate-500'} border rounded-2xl px-5 font-mono text-sm outline-none cursor-not-allowed`}
                    value={editingStaff.email || 'N/A'}
                  />
                  <p className="text-[10px] text-slate-400 px-2">
                    {lang === 'bn' ? 'ম্যানেজার এই ইমেইলটি দিয়ে লগইন করবেন' : 'Manager logs in using this email'}
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2 flex justify-between items-center">
                    <span className="text-blue-600 dark:text-blue-400 font-black">
                      {lang === 'bn' ? 'নতুন পাসওয়ার্ড (Change Password)' : 'New Password'}
                    </span>
                    <span className="text-[9px] text-amber-500 font-bold uppercase tracking-wider">
                      {lang === 'bn' ? 'ঐচ্ছিক' : 'Optional'}
                    </span>
                  </label>
                  <div className="relative">
                    <input 
                      type={showEditStaffPassword ? "text" : "password"} 
                      className={`w-full h-14 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500'} border-2 rounded-2xl pl-5 pr-12 font-bold text-sm outline-none transition-all shadow-inner`}
                      value={editingStaff.password || ''}
                      placeholder={lang === 'bn' ? 'নতুন পাসওয়ার্ড লিখুন (কমপক্ষে ৬ অক্ষর)' : 'Enter new password (min 6 chars)'}
                      onChange={e => setEditingStaff({...editingStaff, password: e.target.value})}
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditStaffPassword(!showEditStaffPassword)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                      title={showEditStaffPassword ? 'Hide password' : 'Show password'}
                    >
                      {showEditStaffPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400 px-2">
                    {lang === 'bn' ? 'পাসওয়ার্ড পরিবর্তন না করতে চাইলে ঘরটি খালি রাখুন।' : 'Leave empty if you do not want to change the password.'}
                  </p>
                </div>
              </div>

              {/* Read Only Mode Setting */}
              <div 
                onClick={() => {
                  const currentPerms = editingStaff.permissions || {};
                  setEditingStaff({
                    ...editingStaff,
                    permissions: {
                      ...currentPerms,
                      read_only: !currentPerms.read_only
                    }
                  });
                }}
                className={`p-5 rounded-2xl border cursor-pointer transition-all ${
                  editingStaff.permissions?.read_only 
                    ? 'border-amber-500/50 bg-amber-500/10 shadow-lg shadow-amber-500/5 ring-1 ring-amber-500/30' 
                    : (madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700 hover:border-slate-600' : 'bg-slate-50 border-slate-200 hover:border-slate-300')
                } hover:scale-[1.01] active:scale-95`}
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-3.5">
                    <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition-colors ${
                      editingStaff.permissions?.read_only ? 'bg-amber-500 text-white shadow-md shadow-amber-500/30' : (madrasah?.theme === 'dark' ? 'bg-slate-700 text-slate-400' : 'bg-slate-200 text-slate-600')
                    }`}>
                      <Eye size={22} />
                    </div>
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-sm font-black uppercase tracking-wider ${
                          editingStaff.permissions?.read_only ? 'text-amber-600 dark:text-amber-400' : (madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900')
                        }`}>
                          {lang === 'bn' ? 'রিড-অনলি মোড (Read Only Mode)' : 'Read Only Mode'}
                        </span>
                        <span className={`text-[9px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                          editingStaff.permissions?.read_only ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400'
                        }`}>
                          {editingStaff.permissions?.read_only ? (lang === 'bn' ? 'শুধু দেখার অনুমতি' : 'View Only') : (lang === 'bn' ? 'সম্পূর্ণ এক্সেস' : 'Normal')}
                        </span>
                      </div>
                      <p className="text-[11px] font-bold text-slate-400 leading-tight">
                        {lang === 'bn' 
                          ? 'এই পারমিশন দিলে ম্যানেজার শুধু তথ্য দেখতে পারবে, কোনো পরিবর্তন বা এডিট করতে পারবে না।' 
                          : 'Read-only permission allows the manager to only view details without editing, saving, or deleting.'}
                      </p>
                    </div>
                  </div>

                  <div className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${
                    editingStaff.permissions?.read_only ? 'bg-amber-500' : (madrasah?.theme === 'dark' ? 'bg-slate-700' : 'bg-slate-300')
                  }`}>
                    <div className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-all ${
                      editingStaff.permissions?.read_only ? 'left-7' : 'left-1'
                    }`} />
                  </div>
                </div>

                {editingStaff.permissions?.read_only && (
                  <div className="mt-3 pt-3 border-t border-amber-500/20 text-[10px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5 font-noto">
                    <CheckCircle2 size={13} className="shrink-0" />
                    <span>{lang === 'bn' ? 'রিড-অনলি পারমিশন সক্রিয়: ম্যানেজার কোনো ডাটা পরিবর্তন করতে পারবেন না।' : 'Read-only permission active: manager cannot make any modifications.'}</span>
                  </div>
                )}
              </div>

              {/* Individual Permissions */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 px-1">
                  <ShieldCheck size={16} className="text-blue-500" />
                  <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-[0.2em]">Module Permissions</h4>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { key: 'read_only', label: lang === 'bn' ? 'রিড-অনলি মোড (Read Only)' : 'Read-Only Mode' },
                    { key: 'institutions', label: 'Manage Institutions' },
                    { key: 'approvals', label: 'Manage Approvals' },
                    { key: 'sms', label: 'Manage SMS' },
                    { key: 'can_use_voice_call', label: 'Voice Call / Broadcast' },
                    { key: 'voice_dashboard', label: 'Voice Gateway / Service' },
                    { key: 'accounting', label: 'Accounting' },
                    { key: 'fees', label: 'Manage Fees' },
                    { key: 'dashboard', label: 'Global Dashboard' },
                    { key: 'tutorials', label: 'Manage Tutorials' },
                    { key: 'can_manage_students', label: 'Manage Students' }
                  ].map(perm => (
                    <div 
                      key={perm.key}
                      onClick={() => {
                        const currentPerms = editingStaff.permissions || {};
                        setEditingStaff({
                          ...editingStaff,
                          permissions: {
                            ...currentPerms,
                            [perm.key]: !currentPerms[perm.key as keyof typeof currentPerms]
                          }
                        });
                      }}
                      className={`flex items-center justify-between p-4 rounded-2xl border cursor-pointer transition-all ${editingStaff.permissions?.[perm.key as keyof typeof editingStaff.permissions] ? 'border-blue-500/30 bg-blue-500/5' : (madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-slate-100')} hover:scale-[1.02] active:scale-95`}
                    >
                      <span className={`text-[11px] font-black uppercase tracking-widest ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-slate-600'}`}>{perm.label}</span>
                      <div className={`w-10 h-5 rounded-full transition-all relative ${editingStaff.permissions?.[perm.key as keyof typeof editingStaff.permissions] ? 'bg-blue-500' : (madrasah?.theme === 'dark' ? 'bg-slate-700' : 'bg-slate-200')}`}>
                        <div className={`w-3 h-3 bg-white rounded-full absolute top-1 transition-all ${editingStaff.permissions?.[perm.key as keyof typeof editingStaff.permissions] ? 'left-6' : 'left-1'}`} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Status Toggle */}
              <div 
                onClick={() => setEditingStaff({...editingStaff, is_active: !editingStaff.is_active})}
                className={`flex items-center justify-between p-5 rounded-2xl border cursor-pointer transition-all ${editingStaff.is_active ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-rose-500/30 bg-rose-500/5'} hover:scale-[1.02] active:scale-95`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full animate-pulse ${editingStaff.is_active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <div className="space-y-0.5">
                    <span className={`text-xs font-black uppercase tracking-widest ${editingStaff.is_active ? 'text-emerald-500' : 'text-rose-500'}`}>Account Status</span>
                    <p className="text-[10px] font-bold text-slate-400">Current state of the user account</p>
                  </div>
                </div>
                <div className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest ${editingStaff.is_active ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'}`}>
                  {editingStaff.is_active ? 'Active' : 'Disabled'}
                </div>
              </div>

              {/* Save Button */}
              <button 
                onClick={handleUpdateStaff}
                disabled={isUpdatingStaff}
                className="w-full h-16 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-[1.25rem] font-black text-sm uppercase tracking-[0.2em] shadow-lg shadow-blue-500/25 flex items-center justify-center gap-3 transition-all active:scale-95"
              >
                {isUpdatingStaff ? (
                  <Loader2 className="animate-spin" size={20} />
                ) : (
                  <>
                    <Save size={20} />
                    {lang === 'bn' ? 'ম্যানেজার ও পাসওয়ার্ড আপডেট করুন' : 'Update Manager Details'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {showStaffForm && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[10000] flex items-center justify-center p-4">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-md rounded-[2.5rem] shadow-2xl border overflow-hidden p-8`}>
                <h4 className={`text-xl font-black font-noto mb-6 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#2E0B5E]'}`}>
                  {lang === 'bn' ? 'নতুন স্টাফ তৈরি করুন' : 'Create New Staff'}
                </h4>
                <div className="space-y-4">
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">Full Name</label>
                    <input 
                      type="text" 
                      value={newStaff.name}
                      onChange={e => setNewStaff({...newStaff, name: e.target.value})}
                      className={`w-full p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      placeholder="Enter name"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">Email Address (Login)</label>
                    <input 
                      type="email" 
                      value={newStaff.email}
                      onChange={e => setNewStaff({...newStaff, email: e.target.value})}
                      className={`w-full p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      placeholder="e.g. manager@deenora.com"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">Password</label>
                    <div className="relative">
                      <input 
                        type={showNewStaffPassword ? "text" : "password"} 
                        value={newStaff.password}
                        onChange={e => setNewStaff({...newStaff, password: e.target.value})}
                        className={`w-full p-4 pr-12 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                        placeholder="Min 6 characters"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewStaffPassword(!showNewStaffPassword)}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                      >
                        {showNewStaffPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">System Role</label>
                    <select 
                      value={newStaff.role}
                      onChange={e => setNewStaff({...newStaff, role: e.target.value as any})}
                      className={`w-full p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold appearance-none ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                    >
                      <option value="manager">Manager</option>
                      <option value="super_admin">Super Admin</option>
                    </select>
                  </div>
                </div>

                <div className="flex gap-3 mt-8">
                  <button 
                    onClick={() => setShowStaffForm(false)}
                    className={`flex-1 p-4 rounded-2xl font-bold transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button 
                    onClick={handleCreateStaff}
                    disabled={saving}
                    className="flex-1 p-4 bg-[#2563EB] text-white rounded-2xl font-bold shadow-lg shadow-blue-500/30 active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    {saving ? <Loader2 className="animate-spin" size={20} /> : <Save size={20} />}
                    {lang === 'bn' ? 'তৈরি করুন' : 'Create'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>,
        document.body
      )}

      {/* Marketer Management Modal */}
      {isEditingMarketers && createPortal(
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xl z-[9999] flex items-end sm:items-center justify-center p-2.5 sm:p-4">
          <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-2xl rounded-t-[2.25rem] sm:rounded-[3rem] shadow-2xl border overflow-hidden flex flex-col max-h-[92vh]`}>
            <div className="p-4 sm:p-8 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <div className="w-10 h-10 sm:w-12 sm:h-12 bg-emerald-50 text-emerald-600 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0">
                  <Users2 size={22} />
                </div>
                <div className="min-w-0">
                  <h3 className={`text-base sm:text-xl font-black font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    {lang === 'bn' ? 'মার্কেটার ব্যবস্থাপনা' : 'Marketer Management'}
                  </h3>
                  <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-widest truncate">
                    {lang === 'bn' ? 'মার্কেটার অ্যাকাউন্ট ও পোর্টাল অ্যাসাইনমেন্ট' : 'Marketer Accounts & Portal Assignments'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsEditingMarketers(false)}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center hover:text-red-500 transition-colors shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-8 overflow-y-auto space-y-4 sm:space-y-6 custom-scrollbar">
              {/* Overall Marketer Revenue & Commission Summary Banner */}
              <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 p-3.5 sm:p-4 rounded-2xl border ${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700/70' : 'bg-blue-50/60 border-blue-100'}`}>
                <div className="space-y-0.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">মোট প্রতিষ্ঠান</p>
                  <p className={`text-sm sm:text-base font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    {marketers.reduce((s, m) => s + (Number(m.assigned_count) || 0), 0).toLocaleString('bn-BD')} টি
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">চলতি মাসের কালেকশন</p>
                  <p className="text-sm sm:text-base font-black text-blue-600 font-noto">
                    ৳ {marketers.reduce((s, m) => s + (Number(m.month_collection) || 0), 0).toLocaleString('bn-BD')}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">চলতি মাসের প্রদেয় কমিশন</p>
                  <p className="text-sm sm:text-base font-black text-emerald-600 font-noto">
                    ৳ {marketers.reduce((s, m) => s + (Number(m.month_commission) || 0), 0).toLocaleString('bn-BD')}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider font-noto">সর্বমোট প্রদেয় কমিশন</p>
                  <p className="text-sm sm:text-base font-black text-purple-600 font-noto">
                    ৳ {marketers.reduce((s, m) => s + (Number(m.total_commission) || 0), 0).toLocaleString('bn-BD')}
                  </p>
                </div>
              </div>

              <div className="flex flex-col xs:flex-row sm:flex-row justify-between items-stretch sm:items-center gap-3">
                <h4 className={`text-xs sm:text-sm font-black uppercase tracking-widest ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                  {lang === 'bn' ? `সকল মার্কেটার ও কমিশন সামারি (${marketers.length})` : `Active Marketers (${marketers.length})`}
                </h4>
                <button 
                  onClick={() => setShowMarketerForm(true)}
                  className="px-4 py-3 sm:py-2.5 bg-[#2563EB] text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-blue-500/30 active:scale-95 transition-all"
                >
                  <Plus size={16} />
                  {lang === 'bn' ? 'নতুন মার্কেটার যোগ করুন' : 'Add New Marketer'}
                </button>
              </div>

              <div className="space-y-3">
                {marketers.map(member => {
                  const commRate = Number(member.commission_rate ?? member.permissions?.commission_rate ?? 30);
                  const baseDed = Number(member.base_deduction ?? member.permissions?.base_deduction ?? 100);
                  const monthCol = Number(member.month_collection || 0);
                  const monthComm = Number(member.month_commission || 0);
                  const totalCol = Number(member.total_collection || 0);
                  const totalComm = Number(member.total_commission || 0);

                  return (
                    <div 
                      key={member.id}
                      className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col gap-3 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start sm:items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center font-black shrink-0 mt-0.5 sm:mt-0">
                            {member.full_name?.[0] || 'M'}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                              <h5 className={`font-black font-noto text-sm break-words ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                                {member.full_name}
                              </h5>
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest ${member.is_active !== false ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>
                                {member.is_active !== false ? (lang === 'bn' ? 'সক্রিয়' : 'Active') : (lang === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive')}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-[#2563EB] font-noto">
                                {lang === 'bn' ? `${(member.assigned_count || 0).toLocaleString('bn-BD')} টি প্রতিষ্ঠান` : `${member.assigned_count || 0} Portals`}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-100 text-purple-700 font-noto">
                                কমিশন: {commRate.toLocaleString('bn-BD')}% (বেস কর্তন: ৳{baseDed.toLocaleString('bn-BD')})
                              </span>
                            </div>
                            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap mt-1">
                              {member.mobile && (
                                <span className="text-[11px] font-bold text-slate-500">
                                  📞 {member.mobile}
                                </span>
                              )}
                              {member.email && (
                                <span className="text-[11px] font-bold text-blue-500 break-all">
                                  ✉️ {member.email}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/60 dark:border-slate-700/60 shrink-0">
                          <button 
                            onClick={() => {
                              setShowEditMarketerPassword(false);
                              setEditingMarketer({
                                ...member,
                                mobile: member.mobile || member.permissions?.mobile || '',
                                commission_rate: String(commRate),
                                base_deduction: String(baseDed),
                                password: ''
                              });
                            }}
                            className="px-3 py-1.5 sm:p-2 rounded-xl bg-blue-50 sm:bg-transparent text-[#2563EB] sm:text-slate-400 hover:text-blue-500 transition-colors flex items-center gap-1.5 text-xs font-black"
                            title={lang === 'bn' ? 'কমিশন ও তথ্য সম্পাদনা করুন' : 'Edit'}
                          >
                            <Edit2 size={16} />
                            <span className="sm:hidden">{lang === 'bn' ? 'কমিশন ও এডিট' : 'Edit'}</span>
                          </button>
                          <button 
                            onClick={() => handleDeleteMarketer(member.id)}
                            className="px-3 py-1.5 sm:p-2 rounded-xl bg-red-50 sm:bg-transparent text-red-500 sm:text-slate-400 hover:text-red-500 transition-colors flex items-center gap-1.5 text-xs font-black"
                            title={lang === 'bn' ? 'ডিলিট করুন' : 'Delete'}
                          >
                            <Trash2 size={16} />
                            <span className="sm:hidden">{lang === 'bn' ? 'ডিলিট' : 'Delete'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Marketer Collection & Payable Commission Mini Breakdown */}
                      <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 border-t border-dashed text-[11px] font-noto ${madrasah?.theme === 'dark' ? 'border-slate-700/80' : 'border-slate-200/80'}`}>
                        <div className={`px-3 py-2 rounded-xl ${madrasah?.theme === 'dark' ? 'bg-slate-900/60' : 'bg-white border border-slate-100'}`}>
                          <span className="text-[9px] font-bold text-slate-400 block">চলতি মাসের কালেকশন</span>
                          <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>৳ {monthCol.toLocaleString('bn-BD')}</span>
                        </div>
                        <div className={`px-3 py-2 rounded-xl ${madrasah?.theme === 'dark' ? 'bg-emerald-950/30 border border-emerald-800/40' : 'bg-emerald-50/70 border border-emerald-100'}`}>
                          <span className="text-[9px] font-bold text-emerald-600/80 block">চলতি মাসের প্রদেয় কমিশন</span>
                          <span className="font-black text-emerald-600">৳ {monthComm.toLocaleString('bn-BD')}</span>
                        </div>
                        <div className={`px-3 py-2 rounded-xl ${madrasah?.theme === 'dark' ? 'bg-slate-900/60' : 'bg-white border border-slate-100'}`}>
                          <span className="text-[9px] font-bold text-slate-400 block">সর্বমোট কালেকশন</span>
                          <span className={`font-black ${madrasah?.theme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>৳ {totalCol.toLocaleString('bn-BD')}</span>
                        </div>
                        <div className={`px-3 py-2 rounded-xl ${madrasah?.theme === 'dark' ? 'bg-purple-950/30 border border-purple-800/40' : 'bg-purple-50/70 border border-purple-100'}`}>
                          <span className="text-[9px] font-bold text-purple-600/80 block">সর্বমোট প্রদেয় কমিশন</span>
                          <span className="font-black text-purple-600">৳ {totalComm.toLocaleString('bn-BD')}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {marketers.length === 0 && (
                  <div className="text-center py-10 sm:py-12 text-slate-400 font-bold text-sm">
                    {lang === 'bn' ? 'কোনো মার্কেটার অ্যাকাউন্ট পাওয়া যায়নি' : 'No marketer accounts found'}
                  </div>
                )}
              </div>
            </div>
          </div>

          {editingMarketer && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[10001] flex items-end sm:items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-300">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-lg rounded-t-[2.25rem] sm:rounded-[3rem] shadow-2xl border overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-300`}>
                <div className="p-5 sm:p-8 pb-3 sm:pb-4 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <div className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}>
                      <Users2 size={22} />
                    </div>
                    <div className="min-w-0">
                      <h4 className={`text-base sm:text-xl font-black font-noto tracking-tight truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {lang === 'bn' ? 'মার্কেটার প্রোফাইল ও কমিশন সেটিং' : 'Marketer Profile & Commission'}
                      </h4>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest truncate">
                        {editingMarketer.email || editingMarketer.full_name}
                      </p>
                    </div>
                  </div>
                  <button 
                    onClick={() => setEditingMarketer(null)}
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all active:scale-90 shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`}
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="p-5 sm:p-8 pt-3 sm:pt-4 overflow-y-auto space-y-4 sm:space-y-5 custom-scrollbar">
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                      {lang === 'bn' ? 'মার্কেটারের নাম (Full Name)' : 'Full Name'}
                    </label>
                    <input 
                      type="text" 
                      value={editingMarketer.full_name}
                      onChange={e => setEditingMarketer({...editingMarketer, full_name: e.target.value})}
                      className={`w-full h-12 sm:h-14 px-4 sm:px-5 rounded-2xl border font-bold text-sm outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:bg-white focus:border-blue-500'}`}
                      placeholder="Enter full name"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">
                      {lang === 'bn' ? 'মোবাইল নম্বর (Mobile)' : 'Mobile Number'}
                    </label>
                    <input 
                      type="tel" 
                      value={editingMarketer.mobile || ''}
                      onChange={e => setEditingMarketer({...editingMarketer, mobile: e.target.value})}
                      className={`w-full h-12 sm:h-14 px-4 sm:px-5 rounded-2xl border font-bold text-sm outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:bg-white focus:border-blue-500'}`}
                      placeholder="017..."
                    />
                  </div>

                  {/* Commission Percentage & Base Deduction Section */}
                  <div className={`p-4 rounded-2xl border space-y-3.5 ${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700' : 'bg-blue-50/50 border-blue-100'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-black text-[#2563EB] uppercase tracking-wider font-noto">
                        কমিশন ও লভ্যাংশ শেয়ারিং সেটআপ
                      </label>
                      <div className="flex items-center gap-1">
                        {[15, 25, 30, 40, 50].map(preset => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setEditingMarketer({ ...editingMarketer, commission_rate: String(preset) })}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all ${
                              Number(editingMarketer.commission_rate) === preset
                                ? 'bg-[#2563EB] text-white shadow-xs'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {preset}%
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-500 font-noto px-1">
                          কমিশন পার্সেন্টেজ (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={editingMarketer.commission_rate ?? 30}
                          onChange={e => setEditingMarketer({ ...editingMarketer, commission_rate: e.target.value })}
                          className={`w-full h-11 px-4 rounded-xl border font-black text-sm outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-[#1E3A8A]'}`}
                          placeholder="30"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-500 font-noto px-1">
                          সফটওয়্যার ফি কর্তন (৳)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={editingMarketer.base_deduction ?? 100}
                          onChange={e => setEditingMarketer({ ...editingMarketer, base_deduction: e.target.value })}
                          className={`w-full h-11 px-4 rounded-xl border font-black text-sm outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-[#1E3A8A]'}`}
                          placeholder="100"
                        />
                      </div>
                    </div>

                    {(() => {
                      const rate = Math.min(100, Math.max(0, Number(editingMarketer.commission_rate) || 0));
                      const ded = Math.max(0, Number(editingMarketer.base_deduction ?? 100));
                      const sampleGross = 500;
                      const commAmt = Math.max(0, sampleGross - ded);
                      const mShare = Number(((commAmt * rate) / 100).toFixed(2));
                      return (
                        <div className={`p-2.5 rounded-xl text-[11px] font-bold font-noto ${madrasah?.theme === 'dark' ? 'bg-slate-900/80 text-slate-300' : 'bg-white/90 text-slate-600 border border-blue-100'}`}>
                          💡 হিসাব উদাহরণ (৳৫০০ পেমেন্টে): ৳৫০০ - ৳{ded.toLocaleString('bn-BD')} (সফটওয়্যার ফি) = ৳{commAmt.toLocaleString('bn-BD')} লভ্যাংশযোগ্য টাকা → <span className="text-emerald-600 font-black">{rate.toLocaleString('bn-BD')}% কমিশন = ৳{mShare.toLocaleString('bn-BD')} মার্কেটারের আয়</span>
                        </div>
                      );
                    })()}
                  </div>

                  {editingMarketer.email && (
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Login Email</label>
                      <div className={`w-full h-12 px-4 sm:px-5 rounded-2xl border flex items-center font-bold text-xs break-all ${madrasah?.theme === 'dark' ? 'bg-slate-800/30 border-slate-800 text-slate-400' : 'bg-slate-100/70 border-slate-200/60 text-slate-500'}`}>
                        {editingMarketer.email}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 px-1">
                      <label className="text-[10px] font-black text-blue-500 uppercase tracking-widest">
                        {lang === 'bn' ? 'নতুন পাসওয়ার্ড সেট করুন (ঐচ্ছিক)' : 'Set New Password (Optional)'}
                      </label>
                      <span className="text-[9px] font-bold text-slate-400">
                        {lang === 'bn' ? 'খালি রাখলে আগের পাসওয়ার্ড থাকবে' : 'Leave blank to keep unchanged'}
                      </span>
                    </div>
                    <div className="relative">
                      <input 
                        type={showEditMarketerPassword ? "text" : "password"}
                        value={editingMarketer.password || ''}
                        onChange={e => setEditingMarketer({...editingMarketer, password: e.target.value})}
                        className={`w-full h-12 sm:h-14 pl-4 sm:pl-5 pr-12 rounded-2xl border font-bold text-sm outline-none transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:bg-white focus:border-blue-500'}`}
                        placeholder={lang === 'bn' ? 'নতুন পাসওয়ার্ড লিখুন (কমপক্ষে ৬ অক্ষর)' : 'Enter new password (min 6 chars)'}
                      />
                      <button
                        type="button"
                        onClick={() => setShowEditMarketerPassword(!showEditMarketerPassword)}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                      >
                        {showEditMarketerPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  <div 
                    onClick={() => setEditingMarketer({...editingMarketer, is_active: editingMarketer.is_active === false ? true : false})}
                    className={`flex items-center justify-between p-4 sm:p-5 rounded-2xl border cursor-pointer transition-all ${editingMarketer.is_active !== false ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-rose-500/30 bg-rose-500/5'} hover:scale-[1.01] active:scale-95`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-3 h-3 rounded-full animate-pulse shrink-0 ${editingMarketer.is_active !== false ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      <div className="space-y-0.5">
                        <span className={`text-xs font-black uppercase tracking-widest ${editingMarketer.is_active !== false ? 'text-emerald-500' : 'text-rose-500'}`}>Account Status</span>
                        <p className="text-[10px] font-bold text-slate-400">
                          {lang === 'bn' ? 'মার্কেটার লগইন সক্রিয়/নিষ্ক্রিয় করুন' : 'Enable or disable marketer login'}
                        </p>
                      </div>
                    </div>
                    <div className={`px-3.5 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest shrink-0 ${editingMarketer.is_active !== false ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'}`}>
                      {editingMarketer.is_active !== false ? 'Active' : 'Disabled'}
                    </div>
                  </div>

                  <button 
                    onClick={handleUpdateMarketer}
                    disabled={isUpdatingMarketer}
                    className="w-full h-14 sm:h-16 bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white rounded-2xl sm:rounded-[1.25rem] font-black text-xs sm:text-sm uppercase tracking-[0.15em] shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2.5 transition-all active:scale-95"
                  >
                    {isUpdatingMarketer ? (
                      <Loader2 className="animate-spin" size={20} />
                    ) : (
                      <>
                        <Save size={18} />
                        {lang === 'bn' ? 'মার্কেটার তথ্য আপডেট করুন' : 'Update Marketer Details'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showMarketerForm && (
            <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[10000] flex items-end sm:items-center justify-center p-2.5 sm:p-4">
              <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-md rounded-t-[2.25rem] sm:rounded-[2.5rem] shadow-2xl border overflow-y-auto max-h-[92vh] p-5 sm:p-8`}>
                <h4 className={`text-lg sm:text-xl font-black font-noto mb-5 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                  {lang === 'bn' ? 'নতুন মার্কেটার তৈরি করুন' : 'Create New Marketer'}
                </h4>
                <div className="space-y-3.5 sm:space-y-4">
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">
                      {lang === 'bn' ? 'মার্কেটারের নাম (Full Name)' : 'Full Name'}
                    </label>
                    <input 
                      type="text" 
                      value={newMarketer.name}
                      onChange={e => setNewMarketer({...newMarketer, name: e.target.value})}
                      className={`w-full p-3.5 sm:p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      placeholder={lang === 'bn' ? 'যেমন: মো: আব্দুল্লাহ' : 'Enter marketer name'}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">
                      {lang === 'bn' ? 'মোবাইল নম্বর (Mobile Number)' : 'Mobile Number'}
                    </label>
                    <input 
                      type="tel" 
                      value={newMarketer.mobile}
                      onChange={e => setNewMarketer({...newMarketer, mobile: e.target.value})}
                      className={`w-full p-3.5 sm:p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      placeholder="017..."
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">
                      {lang === 'bn' ? 'ইমেইল অ্যাড্রেস (Login Email)' : 'Email Address (Login)'}
                    </label>
                    <input 
                      type="email" 
                      value={newMarketer.email}
                      onChange={e => setNewMarketer({...newMarketer, email: e.target.value})}
                      className={`w-full p-3.5 sm:p-4 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                      placeholder="e.g. marketer@deenora.com"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 block px-1">
                      {lang === 'bn' ? 'পাসওয়ার্ড (Password)' : 'Password'}
                    </label>
                    <div className="relative">
                      <input 
                        type={showNewMarketerPassword ? "text" : "password"} 
                        value={newMarketer.password}
                        onChange={e => setNewMarketer({...newMarketer, password: e.target.value})}
                        className={`w-full p-3.5 sm:p-4 pr-12 rounded-2xl border focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}
                        placeholder="Min 6 characters"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewMarketerPassword(!showNewMarketerPassword)}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                      >
                        {showNewMarketerPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  {/* Commission Rate & Base Cost Deduction */}
                  <div className={`p-3.5 rounded-2xl border space-y-3 ${madrasah?.theme === 'dark' ? 'bg-slate-800/60 border-slate-700' : 'bg-blue-50/50 border-blue-100'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black text-[#2563EB] uppercase tracking-wider font-noto">
                        কমিশন ও লভ্যাংশ সেটআপ
                      </span>
                      <div className="flex items-center gap-1">
                        {[15, 25, 30, 40, 50].map(preset => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setNewMarketer({ ...newMarketer, commission_rate: String(preset) })}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all ${
                              Number(newMarketer.commission_rate) === preset
                                ? 'bg-[#2563EB] text-white'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {preset}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] font-black text-slate-500 font-noto mb-1 block">
                          কমিশন পার্সেন্টেজ (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={newMarketer.commission_rate}
                          onChange={e => setNewMarketer({ ...newMarketer, commission_rate: e.target.value })}
                          className={`w-full p-2.5 rounded-xl border font-black text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-[#1E3A8A]'}`}
                          placeholder="30"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black text-slate-500 font-noto mb-1 block">
                          সফটওয়্যার ফি কর্তন (৳)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newMarketer.base_deduction}
                          onChange={e => setNewMarketer({ ...newMarketer, base_deduction: e.target.value })}
                          className={`w-full p-2.5 rounded-xl border font-black text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-[#1E3A8A]'}`}
                          placeholder="100"
                        />
                      </div>
                    </div>
                    {(() => {
                      const rate = Math.min(100, Math.max(0, Number(newMarketer.commission_rate) || 0));
                      const ded = Math.max(0, Number(newMarketer.base_deduction ?? 100));
                      const sampleGross = 500;
                      const commAmt = Math.max(0, sampleGross - ded);
                      const mShare = Number(((commAmt * rate) / 100).toFixed(2));
                      return (
                        <div className={`p-2 rounded-xl text-[10px] font-bold font-noto ${madrasah?.theme === 'dark' ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-600 border border-blue-100'}`}>
                          💡 উদাহরণ (৳৫০০ পেমেন্ট): ৳৫০০ - ৳{ded.toLocaleString('bn-BD')} = ৳{commAmt.toLocaleString('bn-BD')} → <span className="text-emerald-600 font-black">{rate.toLocaleString('bn-BD')}% = ৳{mShare.toLocaleString('bn-BD')} কমিশন</span>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="flex gap-3 mt-6 sm:mt-8">
                  <button 
                    onClick={() => setShowMarketerForm(false)}
                    className={`flex-1 p-3.5 sm:p-4 rounded-2xl font-bold text-sm transition-all active:scale-95 ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button 
                    onClick={handleCreateMarketer}
                    disabled={saving}
                    className="flex-1 p-3.5 sm:p-4 bg-[#2563EB] text-white rounded-2xl font-bold text-sm shadow-lg shadow-blue-500/30 active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                    {lang === 'bn' ? 'তৈরি করুন' : 'Create'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>,
        document.body
      )}

      {isEditingPackages && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-2xl rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[85vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-amber-900/30 text-amber-400 border-amber-900/50' : 'bg-amber-50 text-amber-600 border-amber-100'}`}><Package size={20} strokeWidth={2.5} /></div>
                       <div><h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'সাবস্ক্রিপশন প্যাকেজসমূহ' : 'Subscription Packages'}</h3><p className="text-[7px] font-black text-slate-400 uppercase tracking-[0.2em]">Plan Management</p></div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => { setEditingPackage({ name: '', rate: 0, features: [], sort_order: packages.length + 1 }); setShowPackageForm(true); }} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-400 border-blue-900/50' : 'bg-blue-50 text-blue-600 border-blue-100'}`}><Plus size={18} /></button>
                      <button onClick={() => setIsEditingPackages(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}><X size={18} /></button>
                    </div>
                 </div>
              </div>
              <div className="px-6 pb-8 space-y-6 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {packages.map((pkg) => (
                      <div key={pkg.id} className={`p-5 rounded-[2rem] border relative group ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                        <div className="flex justify-between items-start mb-3">
                          <div>
                            <h4 className={`text-base font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{pkg.name}</h4>
                            <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest">{pkg.rate.toFixed(2)} TK / Student</p>
                          </div>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button onClick={() => { setEditingPackage(pkg); setShowPackageForm(true); }} className="p-2 text-slate-400 hover:text-blue-500"><Edit2 size={14} /></button>
                            <button onClick={() => handleDeletePackage(pkg.id)} className="p-2 text-slate-400 hover:text-red-500"><Trash2 size={14} /></button>
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          {pkg.features.map((f, i) => (
                            <div key={i} className="flex items-center gap-2 text-[10px] font-bold text-slate-500">
                              <CheckCircle2 size={10} className="text-emerald-500" />
                              <span>{f}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                 </div>
              </div>
           </div>
        </div>,
        document.body
      )}

      {showPackageForm && createPortal(
        <div className="modal-overlay bg-slate-900/60 backdrop-blur-md z-[60] animate-in fade-in duration-300">
          <div className={`w-full max-w-md rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[90vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
            <div className="p-6 shrink-0 border-b border-slate-100/10">
              <div className="flex items-center justify-between">
                <h3 className={`text-xl font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{editingPackage?.id ? 'প্যাকেজ এডিট' : 'নতুন প্যাকেজ'}</h3>
                <button onClick={() => setShowPackageForm(false)} className="p-2 text-slate-400 hover:text-slate-600"><X size={20} /></button>
              </div>
            </div>
            <div className="p-6 space-y-5 overflow-y-auto custom-scrollbar">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase px-1">প্যাকেজের নাম</label>
                <input type="text" className={`w-full h-12 rounded-2xl px-4 font-bold outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} value={editingPackage?.name || ''} onChange={(e) => setEditingPackage({...editingPackage, name: e.target.value})} />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase px-1">রেট (প্রতি শিক্ষার্থী)</label>
                <input type="number" step="0.01" className={`w-full h-12 rounded-2xl px-4 font-bold outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} value={editingPackage?.rate || 0} onChange={(e) => setEditingPackage({...editingPackage, rate: parseFloat(e.target.value)})} />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase px-1">ফিচারসমূহ (কমা দিয়ে লিখুন)</label>
                <textarea rows={4} className={`w-full rounded-2xl p-4 font-bold outline-none border resize-none ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} value={editingPackage?.features?.join(', ') || ''} onChange={(e) => setEditingPackage({...editingPackage, features: e.target.value.split(',').map(f => f.trim()).filter(f => f !== '')})} />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase px-1">সিরিয়াল নম্বর</label>
                <input type="number" className={`w-full h-12 rounded-2xl px-4 font-bold outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} value={editingPackage?.sort_order || 0} onChange={(e) => setEditingPackage({...editingPackage, sort_order: parseInt(e.target.value)})} />
              </div>
              <button onClick={handleSavePackage} disabled={saving} className="w-full h-16 bg-[#2563EB] text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[13px] uppercase tracking-[0.25em] mt-4">
                {saving ? <Loader2 className="animate-spin" size={22} /> : <>Save Package</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {isEditingPersonalApi && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-sm rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[85vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-amber-900/30 text-amber-400 border-amber-900/50' : 'bg-amber-50 text-amber-600 border-amber-100'}`}><ShieldCheck size={20} strokeWidth={2.5} /></div>
                       <div><h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'এপিআই সিকিউরিটি' : 'API Security'}</h3><p className="text-[7px] font-black text-slate-400 uppercase tracking-[0.2em]">Personal Account</p></div>
                    </div>
                    <button onClick={() => setIsEditingPersonalApi(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}><X size={18} /></button>
                 </div>
              </div>
              <div className="px-6 pb-8 space-y-5 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 <div className="space-y-2.5">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-1">Personal Gateway Settings</h4>
                    <div className={`p-4 rounded-[2rem] border space-y-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">REVE API Key</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400 focus:border-blue-500/50' : 'bg-white border-slate-100 text-[#2563EB] focus:border-[#2563EB]/50'}`} value={personalApiSettings.reve_api_key} onChange={(e) => setPersonalApiSettings({...personalApiSettings, reve_api_key: e.target.value})} placeholder="Enter REVE API Key" />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Secret Key</label>
                          <input type="password" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400 focus:border-blue-500/50' : 'bg-white border-slate-100 text-[#2563EB] focus:border-[#2563EB]/50'}`} value={personalApiSettings.reve_secret_key} onChange={(e) => setPersonalApiSettings({...personalApiSettings, reve_secret_key: e.target.value})} placeholder="Enter Secret Key" />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Masking / Sender ID</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400 focus:border-blue-500/50' : 'bg-white border-slate-100 text-[#2563EB] focus:border-[#2563EB]/50'}`} value={personalApiSettings.reve_client_id} onChange={(e) => setPersonalApiSettings({...personalApiSettings, reve_client_id: e.target.value})} placeholder="e.g. DEENORA" />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Voice Sender ID</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400 focus:border-blue-500/50' : 'bg-white border-slate-100 text-[#2563EB] focus:border-[#2563EB]/50'}`} value={personalApiSettings.reve_caller_id} onChange={(e) => setPersonalApiSettings({...personalApiSettings, reve_caller_id: e.target.value})} placeholder="e.g. 8801..." />
                       </div>
                    </div>
                 </div>
                 <div className="pt-2">
                    <button onClick={handleSavePersonalApi} disabled={saving} className="relative w-full h-16 bg-amber-500 text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[13px] uppercase tracking-[0.25em]">
                       {saving ? <Loader2 className="animate-spin" size={22} /> : <>Save API Keys</>}
                    </button>
                 </div>
              </div>
           </div>
        </div>,
        document.body
      )}

      {isEditingBulkSMS && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-lg rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[90vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden border-b border-slate-100 dark:border-slate-800">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-blue-900/30 text-blue-400 border-blue-900/50' : 'bg-blue-50 text-[#2563EB] border-blue-100'}`}><LayoutDashboard size={20} strokeWidth={2.5} /></div>
                       <div><h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>SMS Provider Settings</h3><p className="text-[7px] font-black text-slate-400 uppercase tracking-[0.2em]">Multi-Provider Gateway Router</p></div>
                    </div>
                    <button onClick={() => setIsEditingBulkSMS(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}><X size={18} /></button>
                 </div>
              </div>
              <div className="px-6 py-6 space-y-6 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 
                 {/* REVE SMS Provider */}
                 <div className="space-y-3">
                    <div className="flex items-center justify-between">
                       <h4 className="text-[10px] font-black text-blue-500 uppercase tracking-[0.2em]">REVE Gateway</h4>
                       <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-400 border border-blue-100 dark:border-blue-900">REVE SMS</span>
                    </div>
                    <div className={`p-4 rounded-[2rem] border space-y-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="grid grid-cols-2 gap-3 pb-2 border-b border-slate-200 dark:border-slate-700">
                          <label className="flex items-center justify-between p-2.5 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 cursor-pointer">
                             <span className="text-[10px] font-bold dark:text-slate-200">Masking SMS</span>
                             <input 
                                type="checkbox" 
                                className="w-4 h-4 accent-blue-600 rounded" 
                                checked={globalSettings.sms_provider_config?.reve?.masking_enabled ?? true} 
                                onChange={(e) => setGlobalSettings({
                                   ...globalSettings,
                                   sms_provider_config: {
                                      ...globalSettings.sms_provider_config,
                                      reve: { ...globalSettings.sms_provider_config?.reve, masking_enabled: e.target.checked }
                                   }
                                })}
                             />
                          </label>
                          <label className="flex items-center justify-between p-2.5 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 cursor-pointer">
                             <span className="text-[10px] font-bold dark:text-slate-200">Non-Masking SMS</span>
                             <input 
                                type="checkbox" 
                                className="w-4 h-4 accent-blue-600 rounded" 
                                checked={globalSettings.sms_provider_config?.reve?.non_masking_enabled ?? true} 
                                onChange={(e) => setGlobalSettings({
                                   ...globalSettings,
                                   sms_provider_config: {
                                      ...globalSettings.sms_provider_config,
                                      reve: { ...globalSettings.sms_provider_config?.reve, non_masking_enabled: e.target.checked }
                                   }
                                })}
                             />
                          </label>
                       </div>
                       <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">API Key</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.reve_api_key} onChange={(e) => setGlobalSettings({...globalSettings, reve_api_key: e.target.value})} placeholder="REVE API Key" /></div>
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Secret Key</label><input type="password" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.reve_secret_key} onChange={(e) => setGlobalSettings({...globalSettings, reve_secret_key: e.target.value})} placeholder="Secret Key" /></div>
                       </div>
                       <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Masking Sender ID</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.reve_client_id} onChange={(e) => setGlobalSettings({...globalSettings, reve_client_id: e.target.value})} placeholder="e.g. DEENORA" /></div>
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Non-Masking Sender ID</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.reve_non_masking_id || globalSettings.reve_caller_id} onChange={(e) => setGlobalSettings({...globalSettings, reve_non_masking_id: e.target.value, reve_caller_id: e.target.value})} placeholder="e.g. 88096..." /></div>
                       </div>
                    </div>
                 </div>

                 {/* Automas SMS Provider */}
                 <div className="space-y-3">
                    <div className="flex items-center justify-between">
                       <h4 className="text-[10px] font-black text-purple-500 uppercase tracking-[0.2em]">Automas Gateway</h4>
                       <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-md bg-purple-50 text-purple-600 dark:bg-purple-950 dark:text-purple-400 border border-purple-100 dark:border-purple-900">Automas SMS</span>
                    </div>
                    <div className={`p-4 rounded-[2rem] border space-y-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="grid grid-cols-2 gap-3 pb-2 border-b border-slate-200 dark:border-slate-700">
                          <label className="flex items-center justify-between p-2.5 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 cursor-pointer">
                             <span className="text-[10px] font-bold dark:text-slate-200">Masking SMS</span>
                             <input 
                                type="checkbox" 
                                className="w-4 h-4 accent-purple-600 rounded" 
                                checked={globalSettings.sms_provider_config?.automas?.masking_enabled ?? false} 
                                onChange={(e) => setGlobalSettings({
                                   ...globalSettings,
                                   sms_provider_config: {
                                      ...globalSettings.sms_provider_config,
                                      automas: { ...globalSettings.sms_provider_config?.automas, masking_enabled: e.target.checked }
                                   }
                                })}
                             />
                          </label>
                          <label className="flex items-center justify-between p-2.5 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 cursor-pointer">
                             <span className="text-[10px] font-bold dark:text-slate-200">Non-Masking SMS</span>
                             <input 
                                type="checkbox" 
                                className="w-4 h-4 accent-purple-600 rounded" 
                                checked={globalSettings.sms_provider_config?.automas?.non_masking_enabled ?? false} 
                                onChange={(e) => setGlobalSettings({
                                   ...globalSettings,
                                   sms_provider_config: {
                                      ...globalSettings.sms_provider_config,
                                      automas: { ...globalSettings.sms_provider_config?.automas, non_masking_enabled: e.target.checked }
                                   }
                                })}
                             />
                          </label>
                       </div>
                       <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Automas API Key</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-purple-400' : 'bg-white border-slate-200 text-purple-600'}`} value={globalSettings.automas_api_key} onChange={(e) => setGlobalSettings({...globalSettings, automas_api_key: e.target.value})} placeholder="Automas API Key" /></div>
                       <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Masking Sender ID</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-purple-400' : 'bg-white border-slate-200 text-purple-600'}`} value={globalSettings.automas_masking_sender_id} onChange={(e) => setGlobalSettings({...globalSettings, automas_masking_sender_id: e.target.value})} placeholder="Approved Masking ID" /></div>
                          <div className="space-y-1"><label className="text-[9px] font-black text-slate-400 uppercase px-1">Non-Masking Sender ID</label><input type="text" className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-purple-400' : 'bg-white border-slate-200 text-purple-600'}`} value={globalSettings.automas_non_masking_sender_id} onChange={(e) => setGlobalSettings({...globalSettings, automas_non_masking_sender_id: e.target.value})} placeholder="Approved Non-Masking ID" /></div>
                       </div>
                    </div>
                 </div>

                 {/* Rates */}
                 <div className="space-y-3">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">Service Rates (Per Unit)</h4>
                    <div className={`p-4 rounded-[2rem] border grid grid-cols-1 md:grid-cols-2 gap-3 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Non-Masking Rate (TK)</label>
                          <input 
                            type="number" 
                            step="0.01" 
                            className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} 
                            value={globalSettings.sms_provider_config?.non_masking_rate || 0} 
                            onChange={(e) => setGlobalSettings({
                               ...globalSettings,
                               sms_provider_config: {
                                  ...globalSettings.sms_provider_config,
                                  non_masking_rate: parseFloat(e.target.value)
                               }
                            })} 
                          />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Masking Rate (TK)</label>
                          <input 
                            type="number" 
                            step="0.01" 
                            className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} 
                            value={globalSettings.sms_provider_config?.masking_rate || 0} 
                            onChange={(e) => setGlobalSettings({
                               ...globalSettings,
                               sms_provider_config: {
                                  ...globalSettings.sms_provider_config,
                                  masking_rate: parseFloat(e.target.value)
                               }
                            })} 
                          />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Bulk SMS Rate (TK)</label>
                          <input type="number" step="0.01" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.sms_rate} onChange={(e) => setGlobalSettings({...globalSettings, sms_rate: parseFloat(e.target.value)})} />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Voice Call Rate (TK)</label>
                          <input type="number" step="0.01" className={`w-full h-11 rounded-xl px-4 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-white border-slate-200 text-[#2563EB]'}`} value={globalSettings.voice_rate} onChange={(e) => setGlobalSettings({...globalSettings, voice_rate: parseFloat(e.target.value)})} />
                       </div>
                    </div>
                 </div>

                 {/* Default SMS Type & Primary Provider Configuration */}
                 <div className="space-y-3">
                    <h4 className="text-[10px] font-black text-amber-500 uppercase tracking-[0.2em]">Global Routing Rules</h4>
                    <div className={`p-4 rounded-[2rem] border grid grid-cols-1 md:grid-cols-3 gap-3 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Default SMS Type</label>
                          <select 
                             className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-emerald-400' : 'bg-white border-slate-200 text-emerald-600'}`}
                             value={globalSettings.sms_provider_config?.default_type || 'non_masking'}
                             onChange={(e) => setGlobalSettings({
                                ...globalSettings,
                                sms_provider_config: {
                                   ...globalSettings.sms_provider_config,
                                   default_type: e.target.value as any
                                }
                             })}
                          >
                             <option value="masking">Masking SMS</option>
                             <option value="non_masking">Non-Masking SMS</option>
                          </select>
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Masking Primary</label>
                          <select 
                             className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-amber-400' : 'bg-white border-slate-200 text-amber-700'}`}
                             value={globalSettings.sms_provider_config?.primary?.masking || 'reve'}
                             onChange={(e) => setGlobalSettings({
                                ...globalSettings,
                                sms_provider_config: {
                                   ...globalSettings.sms_provider_config,
                                   primary: { ...globalSettings.sms_provider_config?.primary, masking: e.target.value as any }
                                }
                             })}
                          >
                             <option value="reve">REVE</option>
                             <option value="automas">Automas</option>
                          </select>
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Non-Masking Primary</label>
                          <select 
                             className={`w-full h-11 rounded-xl px-3 font-bold text-[11px] outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-amber-400' : 'bg-white border-slate-200 text-amber-700'}`}
                             value={globalSettings.sms_provider_config?.primary?.non_masking || 'reve'}
                             onChange={(e) => setGlobalSettings({
                                ...globalSettings,
                                sms_provider_config: {
                                   ...globalSettings.sms_provider_config,
                                   primary: { ...globalSettings.sms_provider_config?.primary, non_masking: e.target.value as any }
                                }
                             })}
                          >
                             <option value="reve">REVE</option>
                             <option value="automas">Automas</option>
                          </select>
                       </div>
                    </div>
                 </div>

                 <div className="pt-2">
                    <button onClick={handleSaveBulkSMS} disabled={saving} className="relative w-full h-16 bg-[#2563EB] text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[13px] uppercase tracking-[0.25em]">
                       {saving ? <Loader2 className="animate-spin" size={22} /> : <>Save Settings</>}
                    </button>
                 </div>
              </div>
           </div>
        </div>,
        document.body
      )}

      {isEditingGlobalUpdate && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-sm rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[85vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-orange-900/30 text-orange-400 border-orange-900/50' : 'bg-orange-50 text-orange-600 border-orange-100'}`}><Globe size={20} strokeWidth={2.5} /></div>
                       <div><h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'গ্লোবাল আপডেট' : 'Global Update'}</h3><p className="text-[7px] font-black text-slate-400 uppercase tracking-[0.2em]">Service Control</p></div>
                    </div>
                    <button onClick={() => setIsEditingGlobalUpdate(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}><X size={18} /></button>
                 </div>
              </div>
              <div className="px-6 pb-8 space-y-5 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 <div className="space-y-4">
                    <div className={`p-5 rounded-[2rem] border flex items-center justify-between ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="text-left">
                          <h5 className={`text-sm font-black font-noto leading-none ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{lang === 'bn' ? 'আপডেট শো করুন' : 'Show Update Popup'}</h5>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1.5">{lang === 'bn' ? 'সবার জন্য পপআপ' : 'Popup for everyone'}</p>
                       </div>
                       <button 
                          onClick={() => setGlobalSettings({...globalSettings, global_update_active: !globalSettings.global_update_active})} 
                          className={`w-12 h-6 rounded-full relative transition-all duration-300 ${globalSettings.global_update_active ? 'bg-orange-500' : 'bg-slate-300'}`}
                       >
                          <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-300 ${globalSettings.global_update_active ? 'left-6.5' : 'left-0.5'}`} />
                       </button>
                    </div>

                    <div className="space-y-1.5">
                       <div className="flex items-center justify-between px-1">
                          <label className="text-[10px] font-black text-slate-400 uppercase">{lang === 'bn' ? 'আপডেট মেসেজ' : 'Update Message'}</label>
                          <div className="flex flex-wrap items-center gap-1.5">
                             <button 
                                type="button"
                                onClick={() => {
                                   const start = '**';
                                   const end = '**';
                                   const msg = globalSettings.global_update_message;
                                   setGlobalSettings({...globalSettings, global_update_message: msg + (msg && !msg.endsWith(' ') ? ' ' : '') + start + (lang === 'bn' ? 'বোল্ড লেখা' : 'Bold text') + end});
                                }}
                                className="w-8 h-8 bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-lg flex items-center justify-center text-xs font-black shadow-sm hover:scale-105 transition-all font-serif" title="Bold"
                             >
                                B
                             </button>
                             <button 
                                type="button"
                                onClick={() => {
                                   const start = '*';
                                   const end = '*';
                                   const msg = globalSettings.global_update_message;
                                   setGlobalSettings({...globalSettings, global_update_message: msg + (msg && !msg.endsWith(' ') ? ' ' : '') + start + (lang === 'bn' ? 'ইটালিক লেখা' : 'Italic text') + end});
                                }}
                                className="w-8 h-8 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 rounded-lg flex items-center justify-center text-xs italic shadow-sm hover:scale-105 transition-all font-serif" title="Italic"
                             >
                                I
                             </button>
                             <button 
                                type="button"
                                onClick={() => {
                                   const start = '# ';
                                   const msg = globalSettings.global_update_message;
                                   setGlobalSettings({...globalSettings, global_update_message: msg + "\n" + start + (lang === 'bn' ? 'বড় হেডলাইন' : 'Big Heading')});
                                }}
                                className="px-2 h-8 bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 rounded-lg flex items-center justify-center text-[10px] font-black shadow-sm hover:scale-105 transition-all" title="Large Text"
                             >
                                BIG
                             </button>
                             <button 
                                type="button"
                                onClick={() => {
                                   const msg = globalSettings.global_update_message;
                                   const template = (lang === 'bn' ? '[ইউটিউব ভিডিও দেখুন](https://www.youtube.com)' : '[Watch YouTube Video](https://www.youtube.com)');
                                   setGlobalSettings({...globalSettings, global_update_message: msg + (msg ? "\n" : "") + template});
                                }}
                                className="px-2.5 h-8 bg-red-50 dark:bg-red-900/40 text-red-600 dark:text-red-400 rounded-lg flex items-center gap-1 text-[10px] font-black shadow-sm hover:scale-105 transition-all" title="Add YouTube Link"
                             >
                                <Youtube size={13} className="shrink-0" />
                                <span>YouTube</span>
                             </button>
                             <button 
                                type="button"
                                onClick={() => {
                                   const msg = globalSettings.global_update_message;
                                   const template = (lang === 'bn' ? '[লিংক ভিজিট করুন](https://example.com)' : '[Visit Link](https://example.com)');
                                   setGlobalSettings({...globalSettings, global_update_message: msg + (msg ? "\n" : "") + template});
                                }}
                                className="px-2 h-8 bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-lg flex items-center gap-1 text-[10px] font-black shadow-sm hover:scale-105 transition-all" title="Add Web Link"
                             >
                                <Link2 size={13} className="shrink-0" />
                                <span>Link</span>
                             </button>
                          </div>
                       </div>
                       <textarea 
                          rows={6} 
                          className={`w-full rounded-2xl p-4 font-bold outline-none border resize-none text-xs leading-relaxed ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} 
                          value={globalSettings.global_update_message} 
                          onChange={(e) => setGlobalSettings({...globalSettings, global_update_message: e.target.value})}
                          placeholder={lang === 'bn' ? 'এখানে মেসেজ লিখুন। যেকোনো লিংক (যেমন YouTube লিংক) দিলে সরাসরি কাজ করবে...' : 'Write update message here. Any link (e.g. YouTube link) will be clickable...'}
                       />
                       <p className="text-[9px] font-bold text-slate-400 font-noto flex items-center gap-1.5 px-1">
                          <span>💡</span>
                          <span>{lang === 'bn' ? 'টেক্সট বক্সে যেকোনো লিংক বা YouTube ভিডিও লিংক পেস্ট করলে ইউজাররা ক্লিকে সরাসরি যেতে পারবে।' : 'Paste any web link or YouTube link and users can click to open it directly.'}</span>
                       </p>
                    </div>

                    <div className="space-y-2">
                       <label className="text-[10px] font-black text-slate-400 uppercase px-1 flex items-center gap-2">
                          <Type size={12} />
                          {lang === 'bn' ? 'লাইভ প্রিভিউ' : 'Live Preview'}
                       </label>
                       <div className={`p-5 rounded-2xl border text-[11px] min-h-[100px] leading-relaxed break-words font-noto overflow-hidden transition-all ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-slate-50 border-slate-200 text-slate-900 shadow-inner'}`}>
                          <article className="font-noto font-black">
                             <ReactMarkdown
                                components={getMarkdownComponents(madrasah?.theme === 'dark')}
                             >
                                {(() => {
                                   const rawMsg = globalSettings.global_update_message || (lang === 'bn' ? '*মেসেজ লিখলে এখানে প্রিভিউ দেখা যাবে...*' : '*Write message to see preview...*');
                                   return linkifyMarkdown(rawMsg);
                                })()}
                             </ReactMarkdown>
                          </article>
                       </div>
                    </div>


                    <div className="space-y-1.5">
                       <div className="flex items-center justify-between px-1">
                          <label className="text-[10px] font-black text-slate-400 uppercase">{lang === 'bn' ? 'ভার্সন কোড' : 'Version Code'}</label>
                          <span className="text-[8px] font-bold text-orange-500 uppercase">{lang === 'bn' ? 'সবার জন্য পপআপ শো করতে ভার্সন বাড়ান' : 'Increase to force show for all'}</span>
                       </div>
                       <div className="flex gap-2">
                          <input 
                             type="number" 
                             className={`flex-1 h-11 rounded-xl px-4 font-bold text-xs outline-none ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`} 
                             value={globalSettings.global_update_version} 
                             onChange={(e) => setGlobalSettings({...globalSettings, global_update_version: parseInt(e.target.value) || 0})}
                          />
                          <button 
                             onClick={() => setGlobalSettings({...globalSettings, global_update_version: globalSettings.global_update_version + 1})}
                             className="px-4 py-2 bg-orange-100 text-orange-600 rounded-xl font-bold text-[10px] uppercase active:scale-95 transition-all"
                          >
                             +1
                          </button>
                       </div>
                    </div>
                 </div>
                 <div className="pt-2">
                    <button onClick={handleSaveGlobalUpdate} disabled={saving} className="relative w-full h-16 bg-orange-600 text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[13px] uppercase tracking-[0.25em]">
                       {saving ? <Loader2 className="animate-spin" size={22} /> : <>{lang === 'bn' ? 'আপডেট সেভ করুন' : 'Save Update'}</>}
                    </button>
                 </div>
              </div>
           </div>
        </div>,
        document.body
      )}
      {isEditingPayment && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-md rounded-[2.75rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[88vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden border-b border-slate-100 dark:border-slate-800">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-indigo-900/30 text-indigo-400 border-indigo-900/50' : 'bg-indigo-50 text-indigo-600 border-indigo-100'}`}><CreditCard size={20} strokeWidth={2.5} /></div>
                       <div>
                         <h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>Master Payment</h3>
                         <p className="text-[8px] font-black text-slate-400 uppercase tracking-[0.2em]">Global Gateway &amp; EPS API</p>
                       </div>
                    </div>
                    <button onClick={() => setIsEditingPayment(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-50 text-slate-400 border-slate-100'}`}><X size={18} /></button>
                 </div>
              </div>

              <div className="px-5 py-5 pb-8 space-y-5 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                 {loadingEpsConfig && (
                   <div className="flex items-center justify-center gap-2 py-2 text-xs font-bold text-slate-400">
                     <Loader2 size={15} className="animate-spin text-indigo-500" /> গেটওয়ে কনফিগারেশন লোড হচ্ছে...
                   </div>
                 )}

                 {!loadingEpsConfig && (epsConfigError || epsVaultDecryptFailed) && (
                   <div className="p-3 rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-[11px] font-bold font-noto flex items-start gap-2">
                     <AlertCircle size={15} className="shrink-0 mt-0.5" />
                     <span>
                       {epsVaultDecryptFailed
                         ? 'সংরক্ষিত EPS ক্রেডেনশিয়াল (Vault) ডিক্রিপ্ট করা যায়নি। অনুগ্রহ করে EPS User Name, Password এবং Hash Key পুনরায় দিয়ে Save করুন।'
                         : `${epsConfigError} — সংরক্ষিত ক্রেডেনশিয়াল সুরক্ষিত রাখতে সেগুলো আপডেট করা হবে না।`}
                     </span>
                   </div>
                 )}

                 {/* Top Section: Mutually Exclusive ON/OFF Gateway Switches */}
                 <div className="space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em]">পেমেন্ট গেটওয়ে কন্ট্রোল</h4>
                      <span className="text-[9px] font-bold text-slate-400">একটি চালু করলে অন্যটি বন্ধ হবে</span>
                    </div>

                    {/* Card 1: EPS Auto Payment Gateway (API) */}
                    <div className={`p-4 rounded-[1.75rem] border-2 transition-all ${
                      paymentGateway.active_mode === 'eps_api'
                        ? (madrasah?.theme === 'dark' ? 'bg-emerald-950/30 border-emerald-500/50' : 'bg-emerald-50/60 border-emerald-400')
                        : (madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700' : 'bg-slate-50 border-slate-200/80')
                    }`}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 mt-0.5 ${
                            paymentGateway.active_mode === 'eps_api'
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-white text-slate-400 border border-slate-200')
                          }`}>
                            <Zap size={18} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h5 className={`text-xs font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                                EPS অটো পেমেন্ট গেটওয়ে (API)
                              </h5>
                              {paymentGateway.active_mode === 'eps_api' && (
                                <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">ON</span>
                              )}
                            </div>
                            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 leading-snug mt-1 font-noto">
                              বিকাশ, নগদ, রকেট, ভিসা/মাস্টারকার্ড — ১০০% অটোমেটিক ভেরিফিকেশন
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={paymentGateway.active_mode === 'eps_api'}
                          onClick={() => setActiveGatewayMode(paymentGateway.active_mode === 'eps_api' ? 'semi_auto' : 'eps_api')}
                          className={`w-13 h-7 rounded-full relative transition-all duration-300 shrink-0 cursor-pointer ${
                            paymentGateway.active_mode === 'eps_api' ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow-md transition-all duration-300 ${
                            paymentGateway.active_mode === 'eps_api' ? 'left-[26px]' : 'left-0.5'
                          }`} />
                        </button>
                      </div>
                    </div>

                    {/* Card 2: Semi-Auto Recharge System */}
                    <div className={`p-4 rounded-[1.75rem] border-2 transition-all ${
                      paymentGateway.active_mode === 'semi_auto'
                        ? (madrasah?.theme === 'dark' ? 'bg-blue-950/30 border-blue-500/50' : 'bg-blue-50/60 border-blue-400')
                        : (madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700' : 'bg-slate-50 border-slate-200/80')
                    }`}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 mt-0.5 ${
                            paymentGateway.active_mode === 'semi_auto'
                              ? 'bg-blue-600 text-white shadow-sm'
                              : (madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-white text-slate-400 border border-slate-200')
                          }`}>
                            <Smartphone size={18} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h5 className={`text-xs font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'}`}>
                                সেমি-অটো রিচার্জ সিস্টেম (আগের পদ্ধতি)
                              </h5>
                              {paymentGateway.active_mode === 'semi_auto' && (
                                <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-600 text-white">ON</span>
                              )}
                            </div>
                            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 leading-snug mt-1 font-noto">
                              বিকাশ ও নগদ পার্সোনাল সেন্ড মানি সিস্টেম
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={paymentGateway.active_mode === 'semi_auto'}
                          onClick={() => setActiveGatewayMode(paymentGateway.active_mode === 'semi_auto' ? 'eps_api' : 'semi_auto')}
                          className={`w-13 h-7 rounded-full relative transition-all duration-300 shrink-0 cursor-pointer ${
                            paymentGateway.active_mode === 'semi_auto' ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow-md transition-all duration-300 ${
                            paymentGateway.active_mode === 'semi_auto' ? 'left-[26px]' : 'left-0.5'
                          }`} />
                        </button>
                      </div>
                    </div>
                 </div>

                 {/* Middle Section: EPS API Configuration */}
                 <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => setEpsConfigExpanded(prev => !prev)}
                      className="w-full flex items-center justify-between px-1"
                    >
                      <h4 className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-[0.18em]">
                        EPS API কনফিগারেশন
                      </h4>
                      <ChevronDown size={15} className={`text-slate-400 transition-transform ${epsConfigExpanded ? 'rotate-180' : ''}`} />
                    </button>

                    {epsConfigExpanded && (() => {
                      const isSandbox = paymentGateway.eps_environment === 'sandbox';
                      const activeCreds = isSandbox ? epsSandboxCreds : epsLiveCreds;
                      const updateActiveCreds = (patch: Partial<typeof epsLiveCreds>) => {
                        if (isSandbox) {
                          setEpsSandboxCreds(prev => ({ ...prev, ...patch }));
                        } else {
                          setEpsLiveCreds(prev => ({ ...prev, ...patch }));
                        }
                      };
                      const statusReady = isSandbox
                        ? (epsSandboxCreds.vaultReady || epsSandboxCreds.usingEnvVars || epsSandboxCreds.demoFallbackReady)
                        : (epsLiveCreds.vaultReady || epsLiveCreds.usingEnvVars);
                      const statusLabel = isSandbox
                        ? (epsSandboxCreds.vaultReady
                            ? 'Encrypted Vault কনফিগার করা আছে'
                            : epsSandboxCreds.usingEnvVars
                              ? 'Vercel Env Vars সক্রিয়'
                              : 'অফিশিয়াল EPS Sandbox ডেমো রেডি')
                        : (epsLiveCreds.vaultReady
                            ? 'Encrypted Vault ক্রেডেনশিয়াল রেডি'
                            : epsLiveCreds.usingEnvVars
                              ? 'Vercel Env Vars (Live) রেডি'
                              : 'Live ক্রেডেনশিয়াল সেট করা নেই');

                      return (
                        <div className={`p-4 rounded-[2rem] border space-y-3.5 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                          {/* Environment Segmented Toggle */}
                          <div className={`grid grid-cols-2 p-1 rounded-xl border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
                            <button
                              type="button"
                              onClick={() => { setPaymentGateway(prev => ({ ...prev, eps_environment: 'live' })); setEpsTestResult(null); }}
                              className={`py-2 rounded-lg text-[10px] font-black font-noto transition-all ${
                                !isSandbox
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                              }`}
                            >
                              Live (আসল পেমেন্ট)
                            </button>
                            <button
                              type="button"
                              onClick={() => { setPaymentGateway(prev => ({ ...prev, eps_environment: 'sandbox' })); setEpsTestResult(null); }}
                              className={`py-2 rounded-lg text-[10px] font-black font-noto transition-all ${
                                isSandbox
                                  ? 'bg-amber-500 text-white shadow-sm'
                                  : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                              }`}
                            >
                              Sandbox (টেস্ট মোড)
                            </button>
                          </div>

                          {/* Credential Status Pill */}
                          <div className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[10px] font-bold border ${
                            statusReady
                              ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                          }`}>
                            <span className="flex items-center gap-1.5 font-noto">
                              <ShieldCheck size={13} className="shrink-0" />
                              {statusLabel}
                            </span>
                            <span className="uppercase text-[8px] font-black tracking-wider opacity-80">AES-256</span>
                          </div>

                          {/* Credential Inputs */}
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label className="text-[9px] font-black text-slate-400 uppercase px-1">Merchant ID</label>
                              <input
                                type="text"
                                className={`w-full h-10 rounded-xl px-3 font-bold text-[11px] outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                                value={activeCreds.merchantId}
                                onChange={(e) => updateActiveCreds({ merchantId: e.target.value })}
                                placeholder="Merchant UUID"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[9px] font-black text-slate-400 uppercase px-1">Store ID</label>
                              <input
                                type="text"
                                className={`w-full h-10 rounded-xl px-3 font-bold text-[11px] outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                                value={activeCreds.storeId}
                                onChange={(e) => updateActiveCreds({ storeId: e.target.value })}
                                placeholder="Store UUID"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[9px] font-black text-slate-400 uppercase px-1">User Name</label>
                            <input
                              type="text"
                              name={`eps_merchant_user_${paymentGateway.eps_environment}`}
                              autoComplete="off"
                              data-lpignore="true"
                              data-1p-ignore="true"
                              className={`w-full h-10 rounded-xl px-3 font-bold text-[11px] outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                              value={activeCreds.userName}
                              onChange={(e) => updateActiveCreds({ userName: e.target.value })}
                              placeholder="merchant@domain.com"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label className="text-[9px] font-black text-slate-400 uppercase px-1">Password</label>
                              <div className="relative">
                                <input
                                  type={showEpsPassword ? 'text' : 'password'}
                                  name={`eps_merchant_pass_${paymentGateway.eps_environment}`}
                                  autoComplete="new-password"
                                  data-lpignore="true"
                                  data-1p-ignore="true"
                                  className={`w-full h-10 rounded-xl pl-3 pr-9 font-bold text-[11px] outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                                  value={activeCreds.password}
                                  onChange={(e) => updateActiveCreds({ password: e.target.value })}
                                  placeholder={activeCreds.hasPassword ? '•••••••• (পূর্বের কী সংরক্ষিত আছে)' : 'EPS Password'}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowEpsPassword(p => !p)}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                  {showEpsPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                </button>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <label className="text-[9px] font-black text-slate-400 uppercase px-1">Hash Key</label>
                              <div className="relative">
                                <input
                                  type={showEpsHashKey ? 'text' : 'password'}
                                  name={`eps_merchant_hash_${paymentGateway.eps_environment}`}
                                  autoComplete="new-password"
                                  data-lpignore="true"
                                  data-1p-ignore="true"
                                  className={`w-full h-10 rounded-xl pl-3 pr-9 font-bold text-[11px] outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                                  value={activeCreds.hashKey}
                                  onChange={(e) => updateActiveCreds({ hashKey: e.target.value })}
                                  placeholder={activeCreds.hasHashKey ? '•••••••• (পূর্বের কী সংরক্ষিত আছে)' : 'EPS Hash Key'}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowEpsHashKey(p => !p)}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                  {showEpsHashKey ? <EyeOff size={14} /> : <Eye size={14} />}
                                </button>
                              </div>
                            </div>
                          </div>
                          <p className="text-[9.5px] font-bold text-slate-400 font-noto px-1 leading-relaxed">
                            Live ও Sandbox ক্রেডেনশিয়াল আলাদা। সেভ করার আগে অবশ্যই Test EPS API বাটনে চেক করুন।
                          </p>

                          {/* Test Connection Button */}
                          <button
                            type="button"
                            onClick={handleTestEpsConnection}
                            disabled={testingEps}
                            className={`w-full h-10 rounded-xl font-black text-[11px] font-noto flex items-center justify-center gap-2 border transition-all active:scale-[0.98] disabled:opacity-60 ${
                              madrasah?.theme === 'dark'
                                ? 'bg-slate-900 border-emerald-500/40 text-emerald-400 hover:bg-emerald-950/40'
                                : 'bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {testingEps ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                            কানেকশন টেস্ট করুন (Test EPS API)
                          </button>

                          {epsTestResult && (
                            <div className={`p-3 rounded-xl border text-[11px] font-bold flex items-start gap-2 font-noto ${
                              epsTestResult.success
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300'
                                : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300'
                            }`}>
                              {epsTestResult.success ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <AlertCircle size={15} className="shrink-0 mt-0.5" />}
                              <div className="min-w-0 break-words">
                                <p>{epsTestResult.message}</p>
                                {epsTestResult.expireDate && (
                                  <p className="text-[9px] opacity-75 mt-0.5">Token Expires: {epsTestResult.expireDate}</p>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                 </div>

                 {/* Bottom Section: Semi-Auto Numbers & Support (Always editable & preserved) */}
                 <div className="space-y-2.5">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] px-1">সেমি-অটো নম্বর ও সাপোর্ট</h4>
                    <div className={`p-4 rounded-[2rem] border space-y-3.5 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">bKash Number</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-black text-sm outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500/50' : 'bg-white border-slate-200 text-[#1E3A8A] focus:border-[#2563EB]/50'}`} value={globalSettings.bkash_number} onChange={(e) => setGlobalSettings({...globalSettings, bkash_number: e.target.value})} placeholder="bKash Number" />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Nagad Number</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-black text-sm outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500/50' : 'bg-white border-slate-200 text-[#1E3A8A] focus:border-[#2563EB]/50'}`} value={globalSettings.nagad_number} onChange={(e) => setGlobalSettings({...globalSettings, nagad_number: e.target.value})} placeholder="Nagad Number" />
                       </div>
                       <div className="space-y-1">
                          <label className="text-[9px] font-black text-slate-400 uppercase px-1">Support Number</label>
                          <input type="text" className={`w-full h-11 rounded-xl px-4 font-black text-sm outline-none border ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500/50' : 'bg-white border-slate-200 text-[#1E3A8A] focus:border-[#2563EB]/50'}`} value={globalSettings.support_number} onChange={(e) => setGlobalSettings({...globalSettings, support_number: e.target.value})} placeholder="Support Number" />
                       </div>
                    </div>
                 </div>

                 <div className="pt-1">
                    <button onClick={handleSavePayment} disabled={saving || loadingEpsConfig} className="relative w-full h-14 bg-[#2563EB] text-white font-black rounded-full shadow-premium active:scale-95 transition-all flex items-center justify-center gap-3 border border-white/20 text-[12px] uppercase tracking-[0.2em] disabled:opacity-60">
                       {saving ? <Loader2 className="animate-spin" size={20} /> : <>Save Settings</>}
                    </button>
                 </div>
              </div>
           </div>
        </div>,
        document.body
      )}

      {isEditingPendingVoices && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-xl animate-in fade-in duration-300">
           <div className={`w-full max-w-2xl rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-500 border overflow-hidden flex flex-col max-h-[85vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <div className="p-5 shrink-0 relative overflow-hidden border-b border-slate-100 dark:border-slate-800">
                 <div className="flex items-center justify-between relative z-10">
                    <div className="flex items-center gap-3">
                       <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${madrasah?.theme === 'dark' ? 'bg-amber-900/30 text-amber-400 border-amber-900/50' : 'bg-amber-50 text-amber-600 border-amber-100'}`}>
                         <Mic size={20} strokeWidth={2.5} />
                       </div>
                       <div>
                         <h3 className={`text-lg font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                           {lang === 'bn' ? 'ভয়েস পেন্ডিং অনুমোদন' : 'Pending Voice Approvals'}
                         </h3>
                         <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                           {pendingVoices.length} {lang === 'bn' ? 'টি পেন্ডিং ভয়েস বার্তা' : 'Pending Voices'}
                         </p>
                       </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={fetchPendingVoices} 
                        disabled={loadingPendingVoices}
                        className={`p-2 rounded-xl border flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
                        title="রিফ্রেশ"
                      >
                        <RefreshCw size={16} className={loadingPendingVoices ? 'animate-spin' : ''} />
                      </button>
                      <button 
                        onClick={() => {
                          if (activeAudioRef.current) {
                            activeAudioRef.current.pause();
                            activeAudioRef.current = null;
                          }
                          globalAudioPlayer.stop();
                          setPlayingVoiceId(null);
                          setIsEditingPendingVoices(false);
                        }} 
                        className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-500 border-slate-700' : 'bg-slate-50 text-slate-300 border-slate-100'}`}
                      >
                        <X size={18} />
                      </button>
                    </div>
                 </div>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto custom-scrollbar flex-1 relative z-10">
                {loadingPendingVoices ? (
                  <div className="p-12 text-center text-slate-400 font-noto flex flex-col items-center gap-3">
                    <Loader2 size={32} className="animate-spin text-[#2563EB]" />
                    <p className="text-xs font-bold font-noto">ডাটা লোড হচ্ছে...</p>
                  </div>
                ) : pendingVoices.length === 0 ? (
                  <div className="p-12 rounded-[2rem] bg-slate-50 dark:bg-slate-800/50 border-2 border-dashed border-slate-200 dark:border-slate-700 text-center font-noto space-y-3">
                    <CheckCircle2 className="mx-auto text-emerald-500" size={40} />
                    <h3 className="text-base font-black text-slate-700 dark:text-slate-200">
                      কোনো পেন্ডিং ভয়েস নেই!
                    </h3>
                    <p className="text-xs text-slate-400">
                      বর্তমানে সকল ভয়েস অনুমোদিত অবস্থায় রয়েছে।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {pendingVoices.map((v) => {
                      const audioTargetUrl = resolveAudioUrl(v);
                      const instName = allInstitutions.find(i => i.id === v.institution_id)?.name || 'সিস্টেম / অজানা প্রতিষ্ঠান';
                      const isPlaying = playingVoiceId === v.id;
                      const currentSpeed = playbackSpeeds[v.id] || 1.0;
                      const totalDuration = voiceDurations[v.id] || Number(v.duration) || 0;
                      const currentTime = voiceCurrentTimes[v.id] || 0;

                      return (
                        <div 
                          key={v.id}
                          className={`p-5 rounded-[2rem] border shadow-sm space-y-3 transition-all ${
                            madrasah?.theme === 'dark' 
                              ? 'bg-slate-800/90 border-slate-700' 
                              : 'bg-white border-amber-200/80'
                          }`}
                        >
                          {/* Header: Title & Pending Badge */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 flex-1 min-w-0">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800/50 font-noto">
                                <Clock size={11} /> পেন্ডিং ভয়েস
                              </span>
                              <div className="flex items-center gap-2 pt-1">
                                {editingVoiceTitle?.id === v.id ? (
                                  <div className="flex items-center gap-2 flex-1">
                                    <input 
                                      type="text" 
                                      value={editingVoiceTitle.title}
                                      onChange={(e) => setEditingVoiceTitle({ ...editingVoiceTitle, title: e.target.value })}
                                      className="px-3 py-1.5 text-xs font-bold rounded-xl border border-blue-300 dark:bg-slate-900 dark:text-white flex-1"
                                    />
                                    <button 
                                      onClick={handleSaveVoiceTitle}
                                      className="px-3 py-1.5 bg-blue-600 text-white text-xs font-bold rounded-xl"
                                    >
                                      সেভ
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <h4 className={`font-black text-base font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                                      {v.title || 'শিরোনামহীন ভয়েস'}
                                    </h4>
                                    <button
                                      onClick={() => setEditingVoiceTitle({ id: v.id, title: v.title })}
                                      className="p-1 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors cursor-pointer shrink-0"
                                      title="শিরোনাম সম্পাদন করুন"
                                    >
                                      <Edit2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Institution & Metadata */}
                          <div className={`p-3 rounded-2xl border space-y-1.5 text-xs ${madrasah?.theme === 'dark' ? 'bg-slate-900/50 border-slate-700/50' : 'bg-slate-50 border-slate-100'}`}>
                            <p className="font-bold text-slate-700 dark:text-slate-300 font-noto flex items-center gap-1.5">
                              <Building2 size={14} className="text-blue-500 shrink-0" />
                              <span className="truncate">{instName}</span>
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[10px] font-bold text-slate-400 font-mono">
                                তারিখ: {new Date(v.created_at).toLocaleDateString('bn-BD')}
                              </p>
                              <p className="text-xs font-black text-blue-600 dark:text-blue-400 font-noto flex items-center gap-1">
                                <Clock size={12} />
                                <span>সময়কাল: {totalDuration} সেকেন্ড</span>
                                {currentSpeed !== 1.0 && (
                                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono">
                                    ({currentSpeed.toFixed(2)}x: {Math.round(totalDuration / currentSpeed)} সে.)
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>

                          {/* Voice Audio Player Box */}
                          <div className={`p-3.5 rounded-2xl border transition-all ${
                            isPlaying 
                              ? 'bg-blue-50/90 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700 shadow-sm' 
                              : madrasah?.theme === 'dark' 
                                ? 'bg-slate-900/60 border-slate-700/60' 
                                : 'bg-slate-50/80 border-slate-200/80'
                          }`}>
                            {audioTargetUrl ? (
                              <div className="space-y-3">
                                {/* Player Top Bar: Label, status & Speed controls */}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${isPlaying ? 'bg-blue-600 text-white animate-pulse' : 'bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-400'}`}>
                                      <Volume2 size={16} />
                                    </div>
                                    <div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-xs font-black font-noto text-slate-800 dark:text-slate-100">
                                          ভয়েস শুনুন
                                        </span>
                                        {isPlaying && (
                                          <span className="inline-flex items-center px-1.5 py-0.2 text-[9px] font-bold rounded-md bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 animate-pulse font-noto">
                                            প্লে হচ্ছে
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] font-bold text-slate-400 font-mono">
                                        {formatAudioTime(currentTime)} / {formatAudioTime(totalDuration)}
                                      </p>
                                    </div>
                                  </div>

                                  {/* Speed Controls: Clean Stepper [-] 1.05x [+] */}
                                  <div className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
                                    <span className="text-[10px] font-black text-slate-400 font-noto">গতি:</span>

                                    <button
                                      type="button"
                                      onClick={() => changeSpeed(v.id, Math.max(0.5, currentSpeed - 0.05))}
                                      className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 flex items-center justify-center text-sm font-black cursor-pointer active:scale-95 transition-all"
                                      title="০.০৫ কমান"
                                    >
                                      -
                                    </button>

                                    <span 
                                      onClick={() => changeSpeed(v.id, 1.0)}
                                      title="স্বাভাবিক গতিতে (১.০০x) রিসেট করতে ক্লিক করুন"
                                      className="min-w-[44px] text-center text-xs font-black font-mono text-[#2563EB] dark:text-blue-400 cursor-pointer hover:underline select-none"
                                    >
                                      {currentSpeed.toFixed(2)}x
                                    </span>

                                    <button
                                      type="button"
                                      onClick={() => changeSpeed(v.id, Math.min(2.5, currentSpeed + 0.05))}
                                      className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 flex items-center justify-center text-sm font-black cursor-pointer active:scale-95 transition-all"
                                      title="০.০৫ বাড়ান"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>

                                {/* Scrubber & Main Play Button */}
                                <div className="flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => togglePlayVoice(v.id, audioTargetUrl)}
                                    className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all shrink-0 cursor-pointer shadow-md active:scale-95 ${
                                      isPlaying
                                        ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/30 animate-pulse'
                                        : 'bg-[#2563EB] hover:bg-blue-700 text-white shadow-blue-500/20'
                                    }`}
                                    title={isPlaying ? 'পজ করুন' : 'প্লে করুন'}
                                  >
                                    {isPlaying ? <Pause size={22} /> : <Play size={22} className="ml-0.5" fill="currentColor" />}
                                  </button>

                                  <div className="flex-1 min-w-0 space-y-1">
                                    <input
                                      type="range"
                                      min={0}
                                      max={totalDuration || 60}
                                      step={0.1}
                                      value={currentTime}
                                      onChange={(e) => handleSeekVoice(v.id, parseFloat(e.target.value))}
                                      className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-[#2563EB] focus:outline-none"
                                    />
                                    <div className="flex justify-between text-[10px] font-bold text-slate-400 font-mono">
                                      <span>{formatAudioTime(currentTime)}</span>
                                      <span>{formatAudioTime(totalDuration)}</span>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      handleSeekVoice(v.id, 0);
                                      if (!isPlaying) togglePlayVoice(v.id, audioTargetUrl);
                                    }}
                                    className="p-2 rounded-xl text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                                    title="শুরু থেকে শুনুন"
                                  >
                                    <RotateCcw size={16} />
                                  </button>
                                </div>

                                {/* Secondary controls: Native player toggle & external link */}
                                <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => setShowNativeAudio(prev => ({ ...prev, [v.id]: !prev[v.id] }))}
                                    className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer font-noto"
                                  >
                                    <FileAudio size={13} />
                                    {showNativeAudio[v.id] ? 'স্ট্যান্ডার্ড প্লেয়ার লুকান' : 'স্ট্যান্ডার্ড অডিও প্লেয়ার দেখুন'}
                                  </button>

                                  <a
                                    href={audioTargetUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] font-bold text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1 cursor-pointer font-noto"
                                  >
                                    <ExternalLink size={13} />
                                    নতুন ট্যাবে খুলুন
                                  </a>
                                </div>

                                {showNativeAudio[v.id] && (
                                  <div className="pt-1 animate-in fade-in duration-200">
                                    <audio
                                      controls
                                      src={audioTargetUrl}
                                      preload="metadata"
                                      className="w-full h-9 rounded-lg"
                                      controlsList="nodownload"
                                    >
                                      আপনার ব্রাউজারে অডিও প্লেয়ার সাপোর্ট করে না।
                                    </audio>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="p-3 text-center rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 text-xs font-bold font-noto flex items-center justify-center gap-2">
                                <AlertCircle size={16} className="text-amber-500 shrink-0" />
                                <span>এই বার্তাটির অডিও ফাইল লিংক ডাটাবেসে পাওয়া যায়নি। রিফ্রেশ করে দেখুন।</span>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            <button
                              onClick={() => handleApproveVoice(v.id)}
                              className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 font-noto active:scale-95 cursor-pointer"
                            >
                              <CheckCircle2 size={15} />
                              <span>অনুমোদন করুন</span>
                            </button>
                            <button
                              onClick={() => handleRejectVoice(v.id)}
                              className="py-3 px-4 bg-red-50 dark:bg-red-900/30 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-600 dark:text-red-400 font-black text-xs rounded-xl border border-red-200 dark:border-red-800/50 transition-all flex items-center justify-center gap-1 font-noto cursor-pointer active:scale-95"
                            >
                              <XCircle size={15} />
                              <span>বাতিল</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
           </div>
        </div>,
        document.body
      )}

      {isManagingGlobalVoices && (isSuperAdmin || isManager) && createPortal(
        <div className="modal-overlay bg-slate-900/50 backdrop-blur-xl animate-in fade-in duration-300">
          <div className={`w-full max-w-3xl rounded-[3rem] shadow-2xl animate-in zoom-in-95 duration-300 border overflow-hidden flex flex-col max-h-[90vh] relative ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
            {/* Modal Header */}
            <div className="p-5 sm:p-6 shrink-0 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center border shrink-0 ${madrasah?.theme === 'dark' ? 'bg-indigo-900/30 text-indigo-400 border-indigo-900/50' : 'bg-indigo-50 text-indigo-600 border-indigo-100'}`}>
                    <Volume2 size={22} />
                  </div>
                  <div className="min-w-0">
                    <h3 className={`text-base sm:text-lg font-black font-noto tracking-tight truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {lang === 'bn' ? 'সবার জন্য ভয়েস টেমপ্লেট আপলোড' : 'Global Voice Templates'}
                    </h3>
                    <p className="text-[11px] font-bold text-slate-400 font-noto">
                      {lang === 'bn'
                        ? 'এখান থেকে আপলোড করা ভয়েস স্বয়ংক্রিয়ভাবে অনুমোদিত হয়ে সকল প্রতিষ্ঠানের একাউন্টে যুক্ত হবে'
                        : 'Voices uploaded here are auto-approved and immediately available to every institution'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => fetchGlobalVoices(true)}
                    disabled={loadingGlobalVoices}
                    className={`p-2.5 rounded-xl border flex items-center justify-center cursor-pointer ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
                    title={lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}
                  >
                    <RefreshCw size={16} className={loadingGlobalVoices ? 'animate-spin' : ''} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeAudioRef.current) {
                        activeAudioRef.current.pause();
                        activeAudioRef.current = null;
                      }
                      globalAudioPlayer.stop();
                      setPlayingVoiceId(null);
                      setIsManagingGlobalVoices(false);
                    }}
                    className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-90 transition-all border cursor-pointer ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400 border-slate-700' : 'bg-slate-50 text-slate-400 border-slate-200'}`}
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>
            </div>

            <div className="p-5 sm:p-6 space-y-6 overflow-y-auto custom-scrollbar flex-1">
              {/* Upload New Global Voice Card */}
              <form
                onSubmit={handleUploadGlobalVoice}
                className={`p-5 rounded-[2rem] border space-y-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50/80 border-slate-200/80'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`text-sm font-black font-noto flex items-center gap-2 ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    <Upload size={16} className="text-indigo-600" />
                    <span>{lang === 'bn' ? 'নতুন রেডি ভয়েস আপলোড করুন' : 'Upload New Ready Voice'}</span>
                  </h4>
                  <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-noto">
                    {lang === 'bn' ? 'অটো-অনুমোদিত' : 'Auto-Approved'}
                  </span>
                </div>

                {/* Upload Mode Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setGlobalVoiceMode('gsm')}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                      globalVoiceMode === 'gsm'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                        : madrasah?.theme === 'dark'
                          ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-blue-500/50'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${globalVoiceMode === 'gsm' ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-600'}`}>
                      <PhoneCall size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black font-noto truncate">GSM / Awaj Voice</p>
                      <p className={`text-[10px] font-bold font-noto ${globalVoiceMode === 'gsm' ? 'text-blue-100' : 'text-slate-400'}`}>সাধারণ মোবাইল ফোন কল</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setGlobalVoiceMode('internet_only')}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-3 ${
                      globalVoiceMode === 'internet_only'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-500/20'
                        : madrasah?.theme === 'dark'
                          ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500/50'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-300'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${globalVoiceMode === 'internet_only' ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-600'}`}>
                      <Wifi size={18} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black font-noto truncate">Internet Voice</p>
                      <p className={`text-[10px] font-bold font-noto ${globalVoiceMode === 'internet_only' ? 'text-emerald-100' : 'text-slate-400'}`}>অ্যাপ/ইন্টারনেট কল (০ টাকা)</p>
                    </div>
                  </button>
                </div>

                {/* Preset Title Chips */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider px-1 font-noto">
                    {lang === 'bn' ? 'প্রস্তুত শিরোনাম (১-ক্লিকে পূরণ করুন)' : 'Quick Preset Titles'}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {GLOBAL_VOICE_PRESET_CHIPS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGlobalVoiceTitle(preset)}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto border transition-all cursor-pointer active:scale-95 ${
                          globalVoiceTitle === preset
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : madrasah?.theme === 'dark'
                              ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-700'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom Title Input & File Picker */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider px-1 font-noto">
                      {lang === 'bn' ? 'ভয়েসের শিরোনাম' : 'Voice Title'}
                    </label>
                    <input
                      type="text"
                      value={globalVoiceTitle}
                      onChange={(e) => setGlobalVoiceTitle(e.target.value)}
                      placeholder={lang === 'bn' ? 'যেমন: অনুপস্থিতি ভয়েস' : 'e.g. Absent Alert Voice'}
                      className={`w-full h-11 px-4 rounded-xl border text-xs font-bold font-noto outline-none focus:border-indigo-500 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'
                      }`}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider px-1 font-noto">
                      {lang === 'bn' ? 'অডিও ফাইল (.mp3, .wav, .ogg, .m4a, .aac)' : 'Audio File'}
                    </label>
                    <input
                      ref={globalVoiceFileInputRef}
                      type="file"
                      accept=".mp3,.wav,.ogg,.m4a,.aac,audio/*"
                      onChange={(e) => setGlobalVoiceFile(e.target.files?.[0] || null)}
                      className={`w-full h-11 px-3 py-2 rounded-xl border text-xs font-bold font-noto file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[10px] file:font-black file:bg-indigo-50 file:text-indigo-700 cursor-pointer ${
                        madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    />
                  </div>
                </div>

                {/* Duration Feedback Badge + Submit */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {globalVoiceFile && (
                      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-noto truncate max-w-[200px]">
                        {globalVoiceFile.name}
                      </span>
                    )}
                    {globalVoiceDuration > 0 && (
                      globalVoiceDuration <= 30 ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black font-noto bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800">
                          <CheckCircle2 size={12} />
                          {lang === 'bn' ? `${globalVoiceDuration} সেকেন্ড (৩০ সেকেন্ডের ভেতর)` : `${globalVoiceDuration}s (Within 30s)`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black font-noto bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800">
                          <AlertCircle size={12} />
                          {lang === 'bn' ? `${globalVoiceDuration} সেকেন্ড (৩০ সেকেন্ডের বেশি — ২ পালস)` : `${globalVoiceDuration}s (Over 30s — 2 pulses)`}
                        </span>
                      )
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={uploadingGlobalVoice || !globalVoiceTitle.trim() || !globalVoiceFile}
                    className={`h-11 px-6 rounded-xl font-black text-xs font-noto flex items-center justify-center gap-2 transition-all active:scale-95 shrink-0 ${
                      uploadingGlobalVoice || !globalVoiceTitle.trim() || !globalVoiceFile
                        ? 'bg-slate-200 text-slate-400 dark:bg-slate-700 dark:text-slate-500 cursor-not-allowed'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-500/20 cursor-pointer'
                    }`}
                  >
                    {uploadingGlobalVoice ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                    <span>{uploadingGlobalVoice ? (lang === 'bn' ? 'আপলোড হচ্ছে...' : 'Uploading...') : (lang === 'bn' ? 'সবার জন্য প্রকাশ করুন' : 'Publish Globally')}</span>
                  </button>
                </div>
              </form>

              {/* Published Global Voice Templates List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h4 className={`text-xs font-black uppercase tracking-wider font-noto ${madrasah?.theme === 'dark' ? 'text-slate-300' : 'text-[#1E3A8A]'}`}>
                    {lang === 'bn' ? `প্রকাশিত রেডি ভয়েস তালিকা (${globalVoices.length})` : `Published Global Voices (${globalVoices.length})`}
                  </h4>
                </div>

                {loadingGlobalVoices ? (
                  <div className="p-10 text-center flex flex-col items-center gap-2 text-slate-400">
                    <Loader2 size={28} className="animate-spin text-indigo-600" />
                    <p className="text-xs font-bold font-noto">{lang === 'bn' ? 'তালিকা লোড হচ্ছে...' : 'Loading templates...'}</p>
                  </div>
                ) : globalVoices.length === 0 ? (
                  <div className={`p-10 rounded-[2rem] border-2 border-dashed text-center space-y-2 ${madrasah?.theme === 'dark' ? 'bg-slate-800/40 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <Volume2 size={34} className="mx-auto opacity-40" />
                    <p className="text-xs font-black font-noto">
                      {lang === 'bn' ? 'এখনো কোনো গ্লোবাল রেডি ভয়েস আপলোড করা হয়নি' : 'No global voice templates published yet'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {globalVoices.map((gv) => {
                      const audioUrl = resolveAudioUrl(gv);
                      const isPlaying = playingVoiceId === gv.id;
                      const isInternet = gv.provider_status === 'internet_only';
                      const dur = voiceDurations[gv.id] || Number(gv.duration) || 0;
                      return (
                        <div
                          key={gv.id}
                          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                            madrasah?.theme === 'dark' ? 'bg-slate-800/80 border-slate-700' : 'bg-white border-slate-200/80 shadow-2xs'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            {audioUrl ? (
                              <button
                                type="button"
                                onClick={() => togglePlayVoice(gv.id, audioUrl)}
                                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                                  isPlaying ? 'bg-amber-100 text-amber-600' : 'bg-indigo-50 text-indigo-600 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-400'
                                }`}
                                title={lang === 'bn' ? 'প্লে / পজ' : 'Play / Pause'}
                              >
                                {isPlaying ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}
                              </button>
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-400 flex items-center justify-center shrink-0">
                                <Mic size={17} />
                              </div>
                            )}

                            <div className="min-w-0 flex-1 space-y-1">
                              {editingGlobalVoice?.id === gv.id ? (
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={editingGlobalVoice.title}
                                    onChange={(e) => setEditingGlobalVoice({ ...editingGlobalVoice, title: e.target.value })}
                                    className={`flex-1 px-3 py-1.5 rounded-xl border text-xs font-bold font-noto outline-none focus:border-indigo-500 ${
                                      madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-600 text-white' : 'bg-slate-50 border-blue-300 text-slate-800'
                                    }`}
                                  />
                                  <button
                                    type="button"
                                    onClick={handleSaveGlobalVoiceTitle}
                                    disabled={savingGlobalVoiceTitle}
                                    className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-black font-noto cursor-pointer"
                                  >
                                    {savingGlobalVoiceTitle ? '...' : (lang === 'bn' ? 'সেভ' : 'Save')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingGlobalVoice(null)}
                                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-500 text-xs font-bold cursor-pointer"
                                  >
                                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <h5 className={`text-sm font-black font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>
                                    {gv.title || 'শিরোনামহীন'}
                                  </h5>
                                  <button
                                    type="button"
                                    onClick={() => setEditingGlobalVoice({ id: gv.id, title: gv.title || '' })}
                                    className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                                    title={lang === 'bn' ? 'শিরোনাম এডিট করুন' : 'Rename'}
                                  >
                                    <Edit2 size={13} />
                                  </button>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`text-[9px] font-black px-2 py-0.5 rounded-full font-noto border ${
                                  isInternet
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800'
                                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800'
                                }`}>
                                  {isInternet ? 'ইন্টারনেট কল (ফ্রি)' : 'জিএসএম / আওয়াজ'}
                                </span>
                                <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-900/30 dark:text-indigo-300 dark:border-indigo-800 font-noto">
                                  সবার জন্য সক্রিয়
                                </span>
                                {dur > 0 && (
                                  <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 font-noto flex items-center gap-1">
                                    <Clock size={10} /> {dur} সেকেন্ড
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setDeleteGlobalVoiceTarget(gv)}
                              className="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 dark:bg-red-900/30 dark:hover:bg-red-900/50 text-red-600 dark:text-red-400 text-xs font-black font-noto flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Trash2 size={14} />
                              <span>{lang === 'bn' ? 'মুছে ফেলুন' : 'Delete'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {deleteGlobalVoiceTarget && createPortal(
        <div className="modal-overlay bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200 z-[9999]">
          <div className={`w-full max-w-sm rounded-[2.5rem] p-7 shadow-2xl space-y-5 border animate-in zoom-in-95 duration-200 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
            <div className="w-14 h-14 bg-red-50 dark:bg-red-900/30 text-red-500 rounded-full flex items-center justify-center mx-auto">
              <Trash2 size={28} />
            </div>
            <div className="text-center space-y-1.5">
              <h4 className={`text-lg font-black font-noto ${madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                {lang === 'bn' ? 'গ্লোবাল ভয়েস মুছে ফেলবেন?' : 'Delete Global Voice?'}
              </h4>
              <p className="text-xs font-bold text-slate-400 font-noto">
                {lang === 'bn'
                  ? `"${deleteGlobalVoiceTarget.title}" মুছে ফেললে এটি সকল প্রতিষ্ঠানের একাউন্ট থেকে সরে যাবে।`
                  : `Deleting "${deleteGlobalVoiceTarget.title}" will remove it from all institution accounts.`}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={deletingGlobalVoice}
                onClick={() => setDeleteGlobalVoiceTarget(null)}
                className={`flex-1 py-3 rounded-2xl text-xs font-black font-noto cursor-pointer ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deletingGlobalVoice}
                onClick={handleConfirmDeleteGlobalVoice}
                className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-black font-noto flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {deletingGlobalVoice ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                <span>{lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <SubscriptionReminderControlModal
        isOpen={isManagingMonthlyReminders}
        onClose={() => setIsManagingMonthlyReminders(false)}
        lang={lang}
        isDark={madrasah?.theme === 'dark'}
        onUnpaidCountChange={setUnpaidMonthlyCount}
      />

      {showSuccessModal.show && createPortal(
        <div className="modal-overlay bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-300">
          <div className={`w-full max-w-xs rounded-[2.5rem] p-8 shadow-2xl text-center space-y-4 animate-in zoom-in-95 duration-500 ${madrasah?.theme === 'dark' ? 'bg-slate-800 border border-slate-700' : 'bg-white'}`}>
            <div className="w-16 h-16 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center mx-auto"><CheckCircle2 size={32} /></div>
            <div className="space-y-1"><h3 className={`text-xl font-black ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E3A8A]'}`}>{showSuccessModal.title}</h3><p className="text-slate-400 font-bold text-sm">{showSuccessModal.message}</p></div>
            <button onClick={() => setShowSuccessModal({ ...showSuccessModal, show: false })} className="w-full py-4 bg-[#2563EB] text-white font-black rounded-2xl shadow-premium active:scale-95 transition-all">ঠিক আছে</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default SuperAccount;
