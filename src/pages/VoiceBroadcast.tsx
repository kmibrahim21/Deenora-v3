import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  Mic, 
  Upload, 
  CreditCard, 
  Play,
  Pause,
  Send, 
  History, 
  Loader2, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Clock, 
  ChevronDown, 
  Trash2, 
  Smartphone,
  Zap,
  AlertTriangle,
  RefreshCw,
  Users,
  Check,
  Building2,
  X,
  ExternalLink,
  Copy,
  ArrowRight,
  ChevronLeft,
  Lock,
  Timer,
  ShieldCheck,
  Info,
  Plus,
  Square,
  Edit2,
  Sparkles,
  Wifi,
  PhoneCall,
  Search,
  Volume2
} from 'lucide-react';
import { supabase, getAuthHeaders } from 'supabase';
import { Institution, Language, Class, Student, Profile, UserRole, Transaction } from 'types';
import { t } from 'translations';
import { sortMadrasahClasses } from 'pages/Classes';
import { normalizePhone } from 'utils/smsUtils';
import { useOfflineStatus } from 'hooks/useOffline';
import PaymentCheckout from '../components/PaymentCheckout';

import { requestManager } from 'services/RequestManager';
import { isValidUUID } from 'utils/validation';
import { globalAudioPlayer } from '../utils/audioPlayer';
import { getFreshAccessToken, hasInternetVoicePermission, normalizeVoiceAudioUrl } from '../utils/internetVoiceCall';
import VoiceTemplatePickerModal from '../components/voice/VoiceTemplatePickerModal';

interface VoiceBroadcastProps {
  lang: Language;
  madrasah: Institution | null;
  triggerRefresh: () => void;
  dataVersion: number;
  isEmbedded?: boolean;
  role: UserRole;
  profile?: Profile | null;
  onBack: () => void;
  preSelectedStudentIds?: string[];
  preSelectedInstitutionIds?: string[];
  activeYear?: any;
}

const VoiceBroadcast: React.FC<VoiceBroadcastProps> = ({ lang, madrasah, triggerRefresh, dataVersion, isEmbedded = false, role, profile, onBack, preSelectedStudentIds = [], preSelectedInstitutionIds = [], activeYear }) => {
  const isOnline = useOfflineStatus();
  const isTeacher = role === 'teacher';
  const canUseVoice = role !== 'teacher' || profile?.permissions?.can_use_voice_call || profile?.permissions?.voice_dashboard;
  const isPreSelected = preSelectedStudentIds.length > 0;
  const isInstPreSelected = preSelectedInstitutionIds.length > 0;
  const isSuperAdmin = role === 'super_admin';
  const isManager = role === 'manager' || profile?.role === 'manager';
  const canApproveVoice = isSuperAdmin;

  if (!canUseVoice) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] text-center p-6">
        <AlertCircle size={60} className="text-red-500 mb-4" />
        <h2 className="text-xl font-black text-slate-800 mb-2">
          {lang === 'bn' ? 'আপনার অনুমতি নেই' : 'Access Denied'}
        </h2>
        <p className="text-slate-500 mb-6">
          {lang === 'bn' 
            ? 'আপনার এই মডিউলটি ব্যবহার করার অনুমতি নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।' 
            : 'You do not have permission to access this module. Please contact your administrator.'}
        </p>
        <button onClick={onBack} className="px-8 py-3 bg-slate-800 text-white rounded-full font-black">
          {lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
        </button>
      </div>
    );
  }

  const [activeTab, setActiveTab] = useState<'templates' | 'broadcast' | 'recharge' | 'history'>('broadcast');
  const [loading, setLoading] = useState(false);
  
  const modules = useMemo(() => {
    let cfg: any = madrasah?.config_json || {};
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    return {
      voice_broadcast: true,
      ...(cfg?.modules || {})
    };
  }, [madrasah?.config_json]);

  const canUseInternetVoiceCall = useMemo(
    () => hasInternetVoicePermission(madrasah, isSuperAdmin),
    [isSuperAdmin, madrasah]
  );

  const [onlinePaymentEnabled, setOnlinePaymentEnabled] = useState<boolean>(true);

  const availableTabs = useMemo(() => {
    const rawTabs = (['broadcast', 'templates', 'history', 'recharge'] as const);

    return rawTabs.filter(tab => {
      if (tab === 'recharge' && (role === 'teacher' || !onlinePaymentEnabled)) return false;
      if (tab === 'templates' || tab === 'broadcast') return modules.voice_broadcast !== false;
      return true;
    });
  }, [role, modules.voice_broadcast, onlinePaymentEnabled]);

  useEffect(() => {
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0] || 'broadcast');
    }
  }, [availableTabs, activeTab]);
  
  // Wallet state
  const [walletBalance, setWalletBalance] = useState<number>(madrasah?.balance || 0);
  const [verifyingTrxId, setVerifyingTrxId] = useState<string | null>(null);
  const processingRefundsRef = useRef<Set<string>>(new Set());
  const isFetchingHistoryRef = useRef<boolean>(false);
  const hasFetchedSendersRef = useRef(false);
  const isFetchingSendersRef = useRef(false);
  
  // Voices state
  const [voices, setVoices] = useState<any[]>([]);
  const [voiceStatusFilter, setVoiceStatusFilter] = useState<'pending' | 'approved' | 'awaj'>(canApproveVoice ? 'pending' : 'approved');
  const [voiceSourceTab, setVoiceSourceTab] = useState<'system' | 'custom'>('system');
  const [editingVoice, setEditingVoice] = useState<{ id: string; title: string } | null>(null);
  const [isUpdatingTitle, setIsUpdatingTitle] = useState(false);
  const [voiceDurations, setVoiceDurations] = useState<{ [id: string]: number }>({});

  // Upload & Preview & Recording state
  const [uploadName, setUploadName] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<any>(null);

  // Audio Preview & Speed Control state in modal
  const [previewSpeed, setPreviewSpeed] = useState<number>(1.0);
  const [previewAudioPlaying, setPreviewAudioPlaying] = useState<boolean>(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [uploadedFileDuration, setUploadedFileDuration] = useState<number>(0);

  const previewObjectUrl = useMemo(() => {
    if (!uploadFile) return null;
    return URL.createObjectURL(uploadFile);
  }, [uploadFile]);

  useEffect(() => {
    if (uploadFile && previewObjectUrl) {
      const audio = new Audio(previewObjectUrl);
      audio.onloadedmetadata = () => {
        if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
          setUploadedFileDuration(Math.round(audio.duration));
        }
      };
    } else {
      setUploadedFileDuration(0);
    }
  }, [uploadFile, previewObjectUrl]);

  const originalDuration = useMemo(() => {
    if (uploadedFileDuration > 0) return uploadedFileDuration;
    if (recordingTime > 0) return recordingTime;
    return 0;
  }, [recordingTime, uploadedFileDuration]);

  const effectiveDuration = useMemo(() => {
    if (!originalDuration) return 0;
    return Math.round(originalDuration / previewSpeed);
  }, [originalDuration, previewSpeed]);

  useEffect(() => {
    voices.forEach((v) => {
      const audioUrl = v.file_url || v.preview_url || v.url;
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
  }, [voices]);

  const handleUpdateVoiceTitle = async () => {
    if (!editingVoice || !editingVoice.title.trim()) return;
    setIsUpdatingTitle(true);
    try {
      const cleanTitle = editingVoice.title.trim();
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (headers.Authorization) {
        const res = await fetch('/api/awaj', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'update_template', id: editingVoice.id, title: cleanTitle })
        });
        const resJson = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(resJson.error || 'Failed to update voice title');
      } else {
        const { error } = await supabase
          .from('voice_templates')
          .update({ title: cleanTitle })
          .eq('id', editingVoice.id);

        if (error) throw error;
      }

      setVoices(prev => prev.map(v => v.id === editingVoice.id ? { ...v, title: cleanTitle } : v));

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল' : 'Success',
        message: lang === 'bn' ? 'ভয়েসের নাম সফলভাবে পরিবর্তন করা হয়েছে।' : 'Voice title updated successfully.'
      });
      setEditingVoice(null);
    } catch (err: any) {
      console.error('Error updating voice title:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message || 'ভয়েসের নাম পরিবর্তন করতে সমস্যা হয়েছে।'
      });
    } finally {
      setIsUpdatingTitle(false);
    }
  };

  const getPulsesForVoice = (voiceId: string) => {
    const vObj = voices.find(v => v.id === voiceId);
    const duration = voiceDurations[voiceId] || vObj?.duration || 0;
    if (duration > 30) {
      return Math.min(2, Math.ceil(duration / 30));
    }
    return 1;
  };

  const filteredVoices = useMemo(() => {
    return voices.filter(v => {
      const status = v.admin_status || v.provider_status || 'approved';
      if (voiceStatusFilter === 'pending') {
        return status === 'pending';
      }
      if (voiceStatusFilter === 'awaj') {
        return Boolean(v.provider_voice_id || v.provider_voice_name || !v.institution_id);
      }
      return status === 'approved';
    });
  }, [voices, voiceStatusFilter]);

  const selectableVoices = useMemo(() => {
    return voices.filter(v => (v.admin_status || v.provider_status || 'approved') === 'approved');
  }, [voices]);

  const pendingVoicesCount = useMemo(() => {
    return voices.filter(v => (v.admin_status || v.provider_status) === 'pending').length;
  }, [voices]);
  const [apiError, setApiError] = useState<string | null>(null);

  // Transaction state
  const [userTransactions, setUserTransactions] = useState<Transaction[]>([]);
  const [isFetchingTransactions, setIsFetchingTransactions] = useState(false);

  // Broadcast state
  const [broadcastMode, setBroadcastMode] = useState<'internet_voice' | 'gsm_voice'>('gsm_voice');
  const [classes, setClasses] = useState<Class[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [allInstitutions, setAllInstitutions] = useState<Institution[]>([]);
  const [targetType, setTargetType] = useState<'all' | 'class' | 'teachers' | 'all_institutions' | 'specific_institution'>(isSuperAdmin ? 'all_institutions' : 'class');
  const [selectedInstitutionIds, setSelectedInstitutionIds] = useState<string[]>([]);
  const [allStudentsForBroadcast, setAllStudentsForBroadcast] = useState<Array<{ id: string; student_name: string; roll?: any; class_id?: string; guardian_phone?: string; guardian_phone_2?: string }>>([]);
  const [internetCallTitle, setInternetCallTitle] = useState<string>('');
  const [internetCallBody, setInternetCallBody] = useState<string>('');
  const [historySubTab, setHistorySubTab] = useState<'internet_voice' | 'direct_voice'>('direct_voice');
  const [internetVoiceHistory, setInternetVoiceHistory] = useState<Array<{
    call_id: string;
    institution_id: string;
    title: string;
    institution_name: string;
    audio_url: string;
    created_at: string;
    notification_ids?: string[];
    total_sent: number;
    received_count: number;
    pending_count: number;
    recipients: Array<{ guardian_phone: string; student_id: string | null; received: boolean }>;
  }>>([]);
  const [isFetchingInternetHistory, setIsFetchingInternetHistory] = useState(false);
  const [expandedInternetCallId, setExpandedInternetCallId] = useState<string | null>(null);
  const [internetHistoryDeleteConfirm, setInternetHistoryDeleteConfirm] = useState<{
    call_id: string;
    institution_id: string;
    title: string;
    notification_ids?: string[];
  } | null>(null);
  const [isDeletingInternetHistory, setIsDeletingInternetHistory] = useState(false);

  const fetchInternetVoiceHistory = async () => {
    if (!canUseInternetVoiceCall) return;
    if (!isSuperAdmin && (!madrasah?.id || !isValidUUID(madrasah.id))) return;
    setIsFetchingInternetHistory(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const instQuery = madrasah?.id && isValidUUID(madrasah.id)
        ? `&institution_id=${encodeURIComponent(madrasah.id)}`
        : '';
      const res = await fetch(
        `/api/call?action=get_internet_voice_history${instQuery}`,
        {
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }
      );
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.history)) {
          setInternetVoiceHistory(json.history);
        }
      }
    } catch (err) {
      console.error('Error fetching internet voice history:', err);
    } finally {
      setIsFetchingInternetHistory(false);
    }
  };

  const confirmDeleteInternetHistory = async () => {
    if (!internetHistoryDeleteConfirm) return;
    setIsDeletingInternetHistory(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error(lang === 'bn' ? 'সেশন পাওয়া যায়নি। পুনরায় লগইন করুন।' : 'Session not found. Please log in again.');
      }

      const res = await fetch('/api/call?action=delete_internet_voice_history', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          call_id: internetHistoryDeleteConfirm.call_id,
          institution_id: internetHistoryDeleteConfirm.institution_id || madrasah?.id || '',
          notification_ids: internetHistoryDeleteConfirm.notification_ids || [],
        }),
      });
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok || !resJson.success) {
        throw new Error(resJson.error || (lang === 'bn' ? 'ইতিহাস মুছে ফেলা যায়নি।' : 'Failed to delete call history.'));
      }

      const removedCallId = internetHistoryDeleteConfirm.call_id;
      setInternetVoiceHistory((prev) => prev.filter((item) => item.call_id !== removedCallId));
      if (expandedInternetCallId === removedCallId) {
        setExpandedInternetCallId(null);
      }
      setInternetHistoryDeleteConfirm(null);
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফলভাবে মুছে ফেলা হয়েছে' : 'Deleted Successfully',
        message: lang === 'bn' ? 'ইন্টারনেট ভয়েস কল ইতিহাস তালিকা থেকে মুছে দেওয়া হয়েছে।' : 'Internet voice call history removed successfully.',
      });
    } catch (err: any) {
      console.error('Delete internet voice history error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'মুছে ফেলা ব্যর্থ' : 'Delete Failed',
        message: err?.message || 'Failed to delete internet voice call history.',
      });
    } finally {
      setIsDeletingInternetHistory(false);
    }
  };

  useEffect(() => {
    if (!canUseInternetVoiceCall && broadcastMode === 'internet_voice') {
      setBroadcastMode('gsm_voice');
    }
    if (!canUseInternetVoiceCall && historySubTab === 'internet_voice') {
      setHistorySubTab('direct_voice');
    }
  }, [canUseInternetVoiceCall, broadcastMode, historySubTab]);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('');

  useEffect(() => {
    if (broadcastMode === 'gsm_voice' && selectedVoiceId) {
      const selected = voices.find(v => v.id === selectedVoiceId);
      if (selected && (selected.provider_status === 'internet_only' || !selected.provider_voice_id)) {
        setSelectedVoiceId('');
      }
    }
  }, [broadcastMode, selectedVoiceId, voices]);
  const [senders, setSenders] = useState<any[]>([]);
  const [selectedSenderId, setSelectedSenderId] = useState<string>('');
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [classStudents, setClassStudents] = useState<any[]>([]);

  useEffect(() => {
    if (selectedClassId) fetchClassStudents(selectedClassId); else setClassStudents([]);
  }, [selectedClassId]);

  const targetYearId = activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id;
  const isAdvanceOrHistorical = Boolean(activeYear && activeYear.status !== 'active');

  const fetchClassStudents = async (cid: string) => {
    let query = supabase.from('students').select('id, guardian_phone, guardian_phone_2').eq('class_id', cid);
    if (isAdvanceOrHistorical && targetYearId) {
      query = query.eq('academic_year_id', targetYearId);
    } else if (targetYearId) {
      query = query.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
    }
    if ((window as any)._hasIsActive !== false) {
      query = query.eq('is_active', true);
    }
    const { data } = await query;
    if (data) setClassStudents(data);
  };

  useEffect(() => {
    if (isInstPreSelected && isSuperAdmin) {
      setTargetType('specific_institution');
      setSelectedInstitutionIds(preSelectedInstitutionIds);
    }
  }, [isInstPreSelected, preSelectedInstitutionIds, isSuperAdmin]);

  // Audio state
  const [playingId, setPlayingId] = useState<string | null>(null);

  const togglePlay = (id: string, url: string) => {
    if (!url) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অডিও পাওয়া যায়নি' : 'Audio Not Found',
        message: lang === 'bn' ? 'এই টেমপ্লেটের অডিও ফাইল পাওয়া যায়নি।' : 'No audio file found for this template.'
      });
      return;
    }

    globalAudioPlayer.toggle(
      id,
      url,
      (isPlaying) => {
        setPlayingId(isPlaying ? id : null);
      },
      (err) => {
        console.error('Audio playback error:', err);
        setPlayingId(null);
        setStatusModal({
          show: true,
          type: 'error',
          title: lang === 'bn' ? 'প্লেব্যাক এরর' : 'Playback Error',
          message: lang === 'bn' 
            ? 'অডিও প্লে করতে সমস্যা হচ্ছে। দয়া করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।' 
            : 'Failed to play audio. Please check your internet connection and try again.'
        });
      }
    );
  };

  useEffect(() => {
    return () => {
      globalAudioPlayer.stop();
    };
  }, []);

  // History state
  const [currentTime, setCurrentTime] = useState<number>(Date.now());

  // Real-time ticking timer for cooldown & countdown sync
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const [broadcastHistory, setBroadcastHistory] = useState<any[]>([]);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [historyDetails, setHistoryDetails] = useState<any | null>(null);
  const [studentNamesMap, setStudentNamesMap] = useState<Record<string, any>>({});
  const [loadingDetails, setLoadingDetails] = useState<boolean>(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const retryTimestampsRef = useRef<Record<string, number>>({});
  const [retryModal, setRetryModal] = useState<{
    show: boolean,
    broadcast: any,
    failedLogs: any[],
    voiceId: string,
    senderId: string,
    phoneNumbers: string[]
  }>({
    show: false,
    broadcast: null,
    failedLogs: [],
    voiceId: '',
    senderId: '',
    phoneNumbers: []
  });

  const handleClaimRefund = async (broadcastId: string) => {
    setRefundingId(broadcastId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      
      const response = await fetch('/api/voice-refund', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ broadcast_id: broadcastId })
      });

      const result = await response.json();

      if (!response.ok) {
        if (result.already_refunded) {
           setStatusModal({ show: true, type: 'balance', title: lang === 'bn' ? 'অলরেডি রিফান্ডেড' : 'Already Refunded', message: lang === 'bn' ? 'এই ব্রডকাস্টের রিফান্ড আগেই নেওয়া হয়েছে।' : 'Refund for this broadcast has already been claimed.' });
        } else {
           throw new Error(result.error || 'Failed to claim refund');
        }
      } else {
        setStatusModal({ show: true, type: 'success', title: lang === 'bn' ? 'রিফান্ড সফল!' : 'Refund Successful!', message: lang === 'bn' ? `${result.refunded_calls} টি আনরিসিভ কলের জন্য ${result.refund_amount} ৳ আপনার ওয়ালেটে ফেরত দেওয়া হয়েছে।` : `${result.refund_amount} ৳ has been refunded to your wallet for ${result.refunded_calls} unreceived calls.` });
        fetchWalletBalance();
        triggerRefresh();
        fetchUserTransactions();
      }
    } catch (err: any) {
      console.error('Refund claim error:', err);
      setStatusModal({ show: true, type: 'error', title: 'Error', message: err.message || 'Error processing refund' });
    } finally {
      setRefundingId(null);
    }
  };

  const handleClaimRefundAuto = async (broadcastId: string, campaignId?: string) => {
    if (processingRefundsRef.current.has(broadcastId)) {
      return; // Already checking this broadcast
    }
    processingRefundsRef.current.add(broadcastId);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      
      const payload: any = { broadcast_id: broadcastId };
      if (campaignId) payload.campaign_id = campaignId;

      const response = await fetch('/api/voice-refund', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();

      if (response.ok && (result.corrected || result.updated || (!result.already_refunded && result.refund_amount > 0))) {
        if (result.corrected) {
          console.log('Excess refund corrected automatically:', result.message);
        } else {
          console.log(`Auto-refund processed in background: ${result.refund_amount} BDT credited successfully.`);
        }
        // Automatically fetch wallet balance if a refund occurred in the background
        fetchWalletBalance();
        triggerRefresh();
        fetchUserTransactions();
        fetchHistory(true);
      }
    } catch (err: any) {
      console.error('Auto refund claim error:', err);
    } finally {
      processingRefundsRef.current.delete(broadcastId);
    }
  };

  const [historyDeleteConfirm, setHistoryDeleteConfirm] = useState<string | null>(null);

  const handleDeleteHistory = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setHistoryDeleteConfirm(id);
  };

  const confirmDeleteHistory = async () => {
    if (!historyDeleteConfirm) return;
    setIsDeleting(true);
    
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (headers.Authorization) {
        const res = await fetch('/api/awaj', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'delete_broadcast', id: historyDeleteConfirm })
        });
        const resJson = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(resJson.error || 'Failed to delete broadcast history');
      } else {
        const { error } = await supabase.from('voice_broadcasts').delete().eq('id', historyDeleteConfirm);
        if (error) throw error;
      }
      
      setBroadcastHistory(prev => prev.filter(h => h.id !== historyDeleteConfirm));
      if (expandedHistoryId === historyDeleteConfirm) {
        setExpandedHistoryId(null);
        setHistoryDetails(null);
      }
      
      setHistoryDeleteConfirm(null);
      
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফলভাবে মুছে ফেলা হয়েছে' : 'Deleted Successfully',
        message: lang === 'bn' ? 'ব্রডকাস্ট ইতিহাস তালিকা থেকে মুছে দেওয়া হয়েছে।' : 'The broadcast history has been removed from the list.'
      });
    } catch (err: any) {
      console.error('Delete history error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'মুছে ফেলা ব্যর্থ' : 'Delete Failed',
        message: err.message
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // Recharge state
  const [rechargeAmount, setRechargeAmount] = useState('');
  const IS_VOICE_BROADCAST_DISABLED = false;
  const [rechargeStep, setRechargeStep] = useState<1 | 2>(1);
  const [isRecharging, setIsRecharging] = useState(false);
  const [requestSuccess, setRequestSuccess] = useState(false);
  const [adminBkash, setAdminBkash] = useState('০১৭৬৬-XXXXXX');
  const [adminNagad, setAdminNagad] = useState('০১৭৬৬-XXXXXX');
  const [paymentMethod, setPaymentMethod] = useState<'bkash' | 'nagad'>('bkash');
  const [isWaitingPayment, setIsWaitingPayment] = useState(false);
  const [pendingTrxId, setPendingTrxId] = useState<string | null>(null);
  const [voiceRate, setVoiceRate] = useState(madrasah?.voice_rate || 0.45);

  useEffect(() => {
    const initRate = async () => {
      let r = madrasah?.voice_rate;
      try {
        const { data } = await supabase
          .from('system_settings')
          .select('voice_rate, sms_provider_config')
          .eq('id', '00000000-0000-0000-0000-000000000001')
          .single();
        if (data?.sms_provider_config) {
          const pCfg = data.sms_provider_config as any;
          const manualOn = pCfg.manual_payment_enabled !== undefined ? pCfg.manual_payment_enabled !== false : pCfg.online_payment_enabled !== false;
          const epsOn = pCfg.eps_payment_enabled !== undefined ? pCfg.eps_payment_enabled !== false : pCfg.online_payment_enabled !== false;
          setOnlinePaymentEnabled(manualOn || epsOn);
        }
        if (!r) {
          r = data?.voice_rate || 0.45;
        }
      } catch(e) {
        if (!r) r = 0.45;
      }
      setVoiceRate(r);
    };
    if (madrasah) {
      initRate();
    }
  }, [madrasah]);

  // Error/Status Modal
  const [statusModal, setStatusModal] = useState<{show: boolean, type: 'error' | 'balance' | 'success' | 'info', title: string, message: string}>({
    show: false,
    type: 'error',
    title: '',
    message: ''
  });

  const [showDeleteConfirm, setShowDeleteConfirm] = useState<{id: string, providerId: string | null, fileUrl: string | null, title: string} | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Sister Branches for Voice Assignment
  const [childBranches, setChildBranches] = useState<any[]>([]);
  const [assignModalVoice, setAssignModalVoice] = useState<any | null>(null);
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const [assigningVoiceModal, setAssigningVoiceModal] = useState<boolean>(false);
  const [assignVoiceSuccess, setAssignVoiceSuccess] = useState<string>('');
  const [assignVoiceError, setAssignVoiceError] = useState<string>('');

  useEffect(() => {
    const fetchChildBranches = async () => {
      if (!madrasah?.id) return;
      try {
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/branches', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'get-branches', institutionId: madrasah.id })
        });
        const data = await res.json();
        if (res.ok && data.branches) {
          setChildBranches(data.branches.filter((b: any) => !b.isMain));
        }
      } catch (err) {
        console.error("Failed to fetch branches for voice assign:", err);
      }
    };
    fetchChildBranches();
  }, [madrasah?.id]);

  const handleAssignVoiceToBranches = async () => {
    if (!assignModalVoice || selectedBranchIds.length === 0) return;

    setAssigningVoiceModal(true);
    setAssignVoiceError('');
    setAssignVoiceSuccess('');

    try {
      if (isSuperAdmin) {
        const targetId = selectedBranchIds[0];
        const { error } = await supabase.from('voice_templates').update({
          institution_id: targetId,
          admin_status: 'approved',
          provider_status: 'approved'
        }).eq('id', assignModalVoice.id);

        if (error) throw error;

        setAssignVoiceSuccess('ভয়েস বার্তাটি সফলভাবে প্রতিষ্ঠানে এসাইন করা হয়েছে!');
        setTimeout(() => {
          setAssignModalVoice(null);
          setSelectedBranchIds([]);
          setAssignVoiceSuccess('');
          fetchVoices();
        }, 1200);
      } else {
        if (!madrasah?.id) return;
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const res = await fetch('/api/branches', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'assign-voice-template',
            parent_institution_id: madrasah.id,
            voice_template_id: assignModalVoice.id,
            target_branch_ids: selectedBranchIds
          })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to assign voice to branches');

        setAssignVoiceSuccess(data.message || 'ভয়েস মেসেজটি সফলভাবে শাখায় এসাইন করা হয়েছে!');
        setTimeout(() => {
          setAssignModalVoice(null);
          setSelectedBranchIds([]);
          setAssignVoiceSuccess('');
          fetchVoices();
        }, 1500);
      }
    } catch (err: any) {
      console.error('Error assigning voice to branches:', err);
      setAssignVoiceError(err.message || 'এসাইন করতে সমস্যা হয়েছে');
    } finally {
      setAssigningVoiceModal(false);
    }
  };

  useEffect(() => {
    if (!madrasah && !isSuperAdmin) return;
    fetchWalletBalance();
    if (activeTab === 'templates') fetchVoices();
    if (activeTab === 'broadcast') { 
      if (madrasah && isValidUUID(madrasah.id)) {
        fetchClasses();
        fetchTeachers();
        fetchAllStudentsForBroadcast();
      } 
      fetchVoices(); 
      fetchSenders(); 
    }
    if (activeTab === 'history') {
      if (madrasah && isValidUUID(madrasah.id)) {
        fetchAllStudentsForBroadcast();
      }
      fetchHistory();
      fetchVoices();
      fetchSenders();
    }
    if (activeTab === 'recharge') {
      fetchSystemSettings();
      fetchUserTransactions();
    }
  }, [activeTab, madrasah?.id, madrasah?.balance, madrasah?.sms_balance, dataVersion]);

  useEffect(() => {
    if (activeTab === 'history' && historySubTab === 'internet_voice' && canUseInternetVoiceCall) {
      fetchInternetVoiceHistory();
    }
  }, [activeTab, historySubTab, madrasah?.id, canUseInternetVoiceCall, dataVersion]);

  const fetchSystemSettings = async () => {
    const { data } = await supabase.from('system_settings').select('bkash_number, nagad_number, voice_rate, sms_provider_config').single();
    if (data?.bkash_number) setAdminBkash(data.bkash_number);
    if ((data as any)?.nagad_number) setAdminNagad((data as any).nagad_number);
    if (data?.voice_rate && !madrasah?.voice_rate) setVoiceRate(data.voice_rate);
    if (data?.sms_provider_config) {
      const pCfg = data.sms_provider_config as any;
      const manualOn = pCfg.manual_payment_enabled !== undefined ? pCfg.manual_payment_enabled !== false : pCfg.online_payment_enabled !== false;
      const epsOn = pCfg.eps_payment_enabled !== undefined ? pCfg.eps_payment_enabled !== false : pCfg.online_payment_enabled !== false;
      setOnlinePaymentEnabled(manualOn || epsOn);
    }
  };

  const fetchWalletBalance = async () => {
    if (!madrasah && !isSuperAdmin) return;
    
    let targetId = madrasah?.id;
    if (isSuperAdmin && (!targetId || !isValidUUID(targetId))) {
       const { data: sysInst } = await supabase.from('institutions').select('id, balance').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
       if (sysInst && sysInst.length > 0) {
         setWalletBalance(sysInst[0].balance || 0);
         return;
       }
       setWalletBalance(999999);
       return;
    }
    
    if (targetId && isValidUUID(targetId)) {
      try {
        const headers = await getAuthHeaders();
        if (headers.Authorization) {
          const res = await fetch(`/api/awaj?action=wallet_balance&institution_id=${encodeURIComponent(targetId)}`, {
            headers
          });
          if (res.ok) {
            const resJson = await res.json();
            if (typeof resJson.balance === 'number') {
              setWalletBalance(resJson.balance);
              return;
            }
          }
        }
      } catch (err) {
        console.warn('Backend wallet_balance fallback:', err);
      }

      const { data } = await supabase.from('institutions').select('balance').eq('id', targetId).maybeSingle();
      if (data) {
        setWalletBalance(data.balance);
      } else if (typeof madrasah?.balance === 'number') {
        setWalletBalance(madrasah.balance);
      }
    }
  };

  const fetchUserTransactions = async () => {
    if (!madrasah && !isSuperAdmin) return;
    setIsFetchingTransactions(true);
    try {
      let query = supabase.from('transactions')
        .select('*');
      
      if (madrasah?.id && isValidUUID(madrasah.id)) {
        query = query.eq('institution_id', madrasah.id);
      }
      
      const { data } = await query
        .in('module', ['voice', 'wallet'])
        .not('transaction_id', 'like', 'REFUND_%')
        .not('transaction_id', 'like', 'ADD_REFUND_%')
        .not('transaction_id', 'like', 'CORRECT_VOICE_%')
        .order('created_at', { ascending: false })
        .limit(50);
      if (data) setUserTransactions(data);
    } catch (err) {
      console.error('Error fetching transactions:', err);
    } finally {
      setIsFetchingTransactions(false);
    }
  };

  const handleVerifyEpsTransaction = async (tr: any) => {
    if (!tr?.id || verifyingTrxId) return;
    setVerifyingTrxId(tr.id);
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (session?.expires_at && session.expires_at * 1000 < Date.now() + 60_000) {
        const { data: refreshed } = await supabase.auth.refreshSession();
        if (refreshed?.session) session = refreshed.session;
      }
      if (!session?.access_token) {
        throw new Error(lang === 'bn' ? 'সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।' : 'Session expired. Please login again.');
      }

      const res = await fetch('/api/eps', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'verify', trx_id: tr.id })
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || (lang === 'bn' ? 'পেমেন্ট যাচাই করা যায়নি।' : 'Could not verify payment.'));
      }

      const verifiedStatus = String(data.status || '').toLowerCase();
      if (verifiedStatus === 'approved') {
        try { localStorage.removeItem('deenora_eps_return'); } catch {}
        if (madrasah?.id) {
          await requestManager.invalidatePattern(`institution:${madrasah.id}`);
          await requestManager.invalidatePattern(`dashboard_balance:${madrasah.id}`);
        }
        await requestManager.invalidatePattern('transactions');
        await Promise.all([fetchWalletBalance(), fetchUserTransactions()]);
        if (triggerRefresh) triggerRefresh();
        setStatusModal({
          show: true,
          type: 'success',
          title: lang === 'bn' ? 'রিচার্জ সফল' : 'Recharge Successful',
          message: lang === 'bn'
            ? 'আপনার EPS পেমেন্ট সফলভাবে যাচাই করা হয়েছে এবং ভয়েস ব্যালেন্স যুক্ত হয়েছে।'
            : 'Your EPS payment has been verified and voice balance has been credited.'
        });
      } else if (verifiedStatus === 'cancelled') {
        await fetchUserTransactions();
        setStatusModal({
          show: true,
          type: 'error',
          title: lang === 'bn' ? 'পেমেন্ট বাতিল' : 'Payment Cancelled',
          message: lang === 'bn'
            ? 'এই পেমেন্টটি বাতিল করা হয়েছিল।'
            : 'This payment was cancelled.'
        });
      } else if (verifiedStatus === 'rejected') {
        await fetchUserTransactions();
        setStatusModal({
          show: true,
          type: 'error',
          title: lang === 'bn' ? 'পেমেন্ট সম্পন্ন হয়নি' : 'Payment Not Completed',
          message: lang === 'bn'
            ? 'EPS সার্ভারে এই পেমেন্টটি সফল হিসেবে পাওয়া যায়নি।'
            : 'This payment was not confirmed as successful by EPS.'
        });
      } else {
        await fetchUserTransactions();
        setStatusModal({
          show: true,
          type: 'info',
          title: lang === 'bn' ? 'এখনও প্রক্রিয়াধীন' : 'Still Processing',
          message: lang === 'bn'
            ? 'পেমেন্টটি এখনও প্রক্রিয়াধীন রয়েছে। কিছুক্ষণ পর পুনরায় যাচাই করুন।'
            : 'The payment is still pending with EPS. Please try verifying again shortly.'
        });
      }
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'যাচাই ব্যর্থ' : 'Verification Failed',
        message: err?.message || (lang === 'bn' ? 'পেমেন্ট যাচাই করতে সমস্যা হয়েছে।' : 'Failed to verify payment.')
      });
    } finally {
      setVerifyingTrxId(null);
    }
  };

  const fetchVoices = async (forceSync: boolean = false) => {
    if (!madrasah && !isSuperAdmin) return;
    setLoading(true);
    try {
      setApiError(null);

      if (canApproveVoice && allInstitutions.length === 0) {
        const { data: insts } = await supabase.from('institutions').select('*').neq('name', 'SYSTEM_GLOBAL_INTERNAL');
        if (insts) setAllInstitutions(insts);
      }

      let fetchedVoices: any[] = [];
      let fetchSuccess = false;

      // 1. Fetch via backend service-role endpoint (immune to client-side RLS filtering)
      try {
        const headers = await getAuthHeaders();
        const params = new URLSearchParams({
          action: 'templates',
          institution_id: madrasah?.id || ''
        });
        const res = await fetch(`/api/awaj?${params.toString()}`, {
          headers
        });
        if (res.ok) {
          const resJson = await res.json();
          if (resJson.templates && Array.isArray(resJson.templates)) {
            fetchedVoices = resJson.templates;
            fetchSuccess = true;
          }
        }
      } catch (backendErr) {
        console.warn('Backend templates fetch fallback:', backendErr);
      }

      // 2. Fallback to direct client query if backend endpoint was not available
      if (!fetchSuccess) {
        const runVoiceFallback = (includeStatusCol: boolean) => {
          let templateQuery = supabase.from('voice_templates').select('*');
          if (!canApproveVoice && madrasah?.id) {
            const orExpr = includeStatusCol
              ? `institution_id.eq.${madrasah.id},and(institution_id.is.null,admin_status.eq.approved),and(institution_id.is.null,status.eq.approved)`
              : `institution_id.eq.${madrasah.id},and(institution_id.is.null,admin_status.eq.approved)`;
            templateQuery = templateQuery.or(orExpr);
          }
          return templateQuery.order('created_at', { ascending: false });
        };

        let { data: localVoices, error: localVoicesErr } = await runVoiceFallback(true);
        if (localVoicesErr && (localVoicesErr.code === '42703' || String(localVoicesErr.message || '').toLowerCase().includes('status'))) {
          ({ data: localVoices } = await runVoiceFallback(false));
        }
        if (localVoices) {
          fetchedVoices = localVoices.map((row: any) => ({
            ...row,
            is_global: row.institution_id === null || String(row.provider_voice_name || '').startsWith('[GLOBAL] ')
          }));
        }
      } else {
        fetchedVoices = fetchedVoices.map((row: any) => ({
          ...row,
          is_global: Boolean(row.is_global || row.institution_id === null || String(row.provider_voice_name || '').startsWith('[GLOBAL] '))
        }));
      }

      setVoices(fetchedVoices);

      // Only query Awaj API if forceSync is explicitly requested
      if (forceSync) {
        let apiVoices: any[] = [];
        const syncHeaders = await getAuthHeaders();
        const response = await fetch('/api/awaj/voices', { headers: syncHeaders });
        if (response.ok) {
          const data = await response.json();
          apiVoices = Array.isArray(data) ? data : (data.voices || data.data || []);
        } else {
          const errData = await response.json().catch(() => ({}));
          setApiError(errData.error || (lang === 'bn' ? 'ভয়েস তালিকা সিঙ্ক করা সম্ভব হয়নি।' : 'Failed to sync voice list'));
        }

        if (fetchedVoices && fetchedVoices.length > 0 && apiVoices.length > 0) {
          const syncedVoices = [];
          for (const localVoice of fetchedVoices) {
            // Try to find matching voice in API by ID or Name
            const awajVoice = apiVoices.find(v => 
              (localVoice.provider_voice_id && v.id && v.id.toString() === localVoice.provider_voice_id.toString()) || 
              (v.name && v.name.toLowerCase() === (localVoice.title || '').toLowerCase()) ||
              (v.name && v.name.toLowerCase() === (localVoice.provider_voice_name || '').toLowerCase())
            );

            const newProviderId = awajVoice?.id ? awajVoice.id.toString() : localVoice.provider_voice_id;
            const newProviderName = awajVoice?.name || localVoice.provider_voice_name;
            const awajUrl = awajVoice?.file_url || awajVoice?.preview_url || awajVoice?.url || awajVoice?.path || '';
            
            // Sync provider metadata and file_url without overwriting admin_status
            const updatesToApply: any = {};
            if (newProviderId && localVoice.provider_voice_id !== newProviderId) {
              updatesToApply.provider_voice_id = newProviderId;
              localVoice.provider_voice_id = newProviderId;
            }
            if (newProviderName && localVoice.provider_voice_name !== newProviderName) {
              updatesToApply.provider_voice_name = newProviderName;
              localVoice.provider_voice_name = newProviderName;
            }
            if (awajUrl && (!localVoice.file_url || localVoice.file_url.trim() === '')) {
              let cleanAwajUrl = awajUrl.trim();
              if (!cleanAwajUrl.startsWith('http') && !cleanAwajUrl.startsWith('data:')) {
                const cleanPath = cleanAwajUrl.startsWith('/') ? cleanAwajUrl : `/${cleanAwajUrl}`;
                cleanAwajUrl = `https://api.awajdigital.com${cleanPath}`;
              }
              updatesToApply.file_url = cleanAwajUrl;
              localVoice.file_url = cleanAwajUrl;
            }

            if (Object.keys(updatesToApply).length > 0) {
              await supabase.from('voice_templates').update(updatesToApply).eq('id', localVoice.id);
            }
            syncedVoices.push(localVoice);
          }
          setVoices(syncedVoices);
        }
      }

    } catch (error: any) {
      console.error('Error fetching voices:', error);
      setApiError(error.message || 'Failed to fetch voices. Please check your internet connection or server status.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteVoice = async () => {
    if (!showDeleteConfirm) return;
    setIsDeleting(true);
    try {
      const { id, providerId, fileUrl } = showDeleteConfirm;
      // 1. Delete from Awaj Digital if linked
      if (providerId) {
        const delVoiceHeaders = await getAuthHeaders();
        await fetch(`/api/awaj/voices/${providerId}`, { method: 'DELETE', headers: delVoiceHeaders });
      }
      
      if (fileUrl && fileUrl.includes('supabase.co')) {
        const cleanUrl = String(fileUrl).split('?')[0].trim();
        const match = cleanUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
        if (match && match[1] && match[2]) {
          await supabase.storage.from(decodeURIComponent(match[1])).remove([decodeURIComponent(match[2])]);
        } else {
          const fileName = cleanUrl.split('/').pop();
          if (fileName) {
            await supabase.storage.from('voice-templates').remove([`voices/${decodeURIComponent(fileName)}`]);
          }
        }
      }

      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      if (headers.Authorization) {
        const res = await fetch('/api/awaj', {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'delete_template', id })
        });
        const resJson = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(resJson.error || 'Failed to delete voice template');
      } else {
        const { error } = await supabase.from('voice_templates').delete().eq('id', id);
        if (error) throw error;
      }
      
      setVoices(voices.filter(v => v.id !== id));
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল' : 'Success',
        message: lang === 'bn' ? 'ভয়েস সফলভাবে ডিলিট করা হয়েছে' : 'Voice deleted successfully.'
      });
      setShowDeleteConfirm(null);
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const fetchSenders = async (force: boolean = false) => {
    if (hasFetchedSendersRef.current && !force) {
      return; // Already loaded, skip API call to optimize speed
    }
    if (isFetchingSendersRef.current) {
      return; // Fetch already in progress, avoid double calls
    }
    isFetchingSendersRef.current = true;
    try {
      setApiError(null);
      let sendersList: any[] = [];
      
      // Fetch default senders from Awaj API
      const senderHeaders = await getAuthHeaders();
      const response = await fetch('/api/awaj/senders', { headers: senderHeaders }).catch(() => null);
      
      if (response && response.ok) {
        const data = await response.json();
        let fetchedList = Array.isArray(data) ? data : (data.senders || data.data || []);
        
        // Keep only valid senders, specifically excluding the one ending in 98 and keeping 84
        sendersList = fetchedList.filter(s => {
          const num = String(s.callingNumber || s.caller_id || s.id || '');
          // Hide 98, show 84
          if (num.endsWith('98')) return false;
          return num.endsWith('84') || num.length > 5;
        });

        console.log('Awaj Senders List (Filtered):', sendersList);
      } else {
        // Safe local fallback list if API is unreachable or times out
        sendersList = [
          {
            id: '9610993084',
            callingNumber: '09610993084',
            name: 'Official Sender (09610993084)'
          }
        ];
      }

      if (madrasah?.voice_sender_id) {
        // Check if it's already in the list
        const exists = sendersList.some(s => 
          (s.callingNumber === madrasah.voice_sender_id) || 
          (s.caller_id === madrasah.voice_sender_id) || 
          (s.id === madrasah.voice_sender_id)
        );

        if (!exists) {
          sendersList.unshift({
            id: madrasah.voice_sender_id,
            callingNumber: madrasah.voice_sender_id,
            name: 'Dedicated Sender ID'
          });
        }
      }

      setSenders(sendersList);
      if (sendersList.length > 0 && !selectedSenderId) {
        setSelectedSenderId(sendersList[0].id || sendersList[0].callingNumber || sendersList[0].caller_id);
      }
      hasFetchedSendersRef.current = true;
    } catch (error: any) {
      console.error('Error fetching senders:', error);
      // Hard fallback
      const fallbackList = [
        {
          id: '9610993084',
          callingNumber: '09610993084',
          name: 'Official Sender (09610993084)'
        }
      ];
      if (madrasah?.voice_sender_id) {
        fallbackList.unshift({
          id: madrasah.voice_sender_id,
          callingNumber: madrasah.voice_sender_id,
          name: 'Dedicated Sender ID'
        });
      }
      setSenders(fallbackList);
      if (fallbackList.length > 0 && !selectedSenderId) {
        setSelectedSenderId(fallbackList[0].id || fallbackList[0].callingNumber);
      }
      // Mark as fetched so we don't spam if down
      hasFetchedSendersRef.current = true;
    } finally {
      isFetchingSendersRef.current = false;
    }
  };

  useEffect(() => {
    if (madrasah) {
      fetchSenders();
    }
  }, [madrasah]);

  
  const fetchTeachers = async () => {
    if (!madrasah) return;
    try {
      const { data: directData, error: directError } = await supabase
        .from('teachers')
        .select('id, teacher_name, mobile, name:teacher_name, phone:mobile, designation, photo_url, is_active, status, permissions')
        .eq('institution_id', madrasah.id)
        .eq('is_active', true);

      let data = directData || [];
      if (directError || data.length === 0) {
        try {
          const tRes = await fetch(`/api/teachers/list?institute_id=${encodeURIComponent(madrasah.id)}&t=${Date.now()}`);
          if (tRes.ok) {
            const tJson = await tRes.json().catch(() => ({}));
            if (Array.isArray(tJson.teachers)) {
              data = tJson.teachers.filter((t: any) => t.is_active !== false);
            }
          }
        } catch (fallbackErr) {
          console.warn('Teachers API fallback failed in VoiceBroadcast:', fallbackErr);
        }
      }

      if (data) {
        const today = new Date().toISOString().split('T')[0];
        const formattedTeachers = data.map((t: any) => {
          let parsedPermissions: any = {};
          if (typeof t.permissions === 'string') {
            try { parsedPermissions = JSON.parse(t.permissions); } catch(e) {}
          } else {
            parsedPermissions = t.permissions || {};
          }
          return {
            ...t,
            name: t.teacher_name || t.name,
            phone: t.mobile || t.phone,
            leave_date: parsedPermissions.leave_date
          };
        });
        
        const activeTeachers = formattedTeachers.filter((t: any) => {
          if (!t.leave_date) return true;
          const ld = String(t.leave_date).trim();
          if (ld === '') return true;
          return ld > today;
        });
        setTeachers(activeTeachers);
      }
    } catch (e) {
      console.error('Error fetching teachers in VoiceBroadcast:', e);
    }
  };

  const fetchAllStudentsForBroadcast = async () => {
    if (!madrasah?.id || !isValidUUID(madrasah.id)) return;
    try {
      let query = supabase
        .from('students')
        .select('id, student_name, roll, class_id, guardian_phone, guardian_phone_2')
        .eq('institution_id', madrasah.id)
        .order('roll', { ascending: true })
        .limit(2000);
      if (isAdvanceOrHistorical && targetYearId) {
        query = query.eq('academic_year_id', targetYearId);
      } else if (targetYearId) {
        query = query.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
      }
      if ((window as any)._hasIsActive !== false) {
        query = query.eq('is_active', true);
      }
      const { data } = await query;
      if (data) setAllStudentsForBroadcast(data);
    } catch (e) {
      console.warn('Error fetching students for voice broadcast selector:', e);
    }
  };

  const fetchClasses = async () => {
    if (!madrasah) return;

    if (isSuperAdmin) {
      const { data: insts } = await supabase.from('institutions').select('*').neq('name', 'SYSTEM_GLOBAL_INTERNAL');
      if (insts) setAllInstitutions(insts);
    }

    try {
      const { data } = await requestManager.cachedFetch(
        'classes',
        (q) => q.select('*').eq('institution_id', madrasah.id).order('sort_order', { ascending: true }),
        `classes:${madrasah.id}`,
        30 * 60 * 1000 // 30 mins
      );

      if (data) {
        let filteredClasses = data;
        if (role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
          filteredClasses = data.filter(cls => profile.permissions?.allowed_classes?.includes(cls.id));
        }
        setClasses(sortMadrasahClasses(filteredClasses));
      }
    } catch (e) {
      console.error('Error fetching classes in VoiceBroadcast:', e);
    }
  };

  const fetchHistory = async (isBackground = false) => {
    if (!madrasah && !isSuperAdmin) return;
    if (isFetchingHistoryRef.current) return;
    isFetchingHistoryRef.current = true;
    if (!isBackground) setLoading(true);
    
    try {
      const fifteenDaysAgo = new Date();
      fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);

      let data: any[] | null = null;
      let refundTxs: any[] | null = null;

      const authHeaders = await getAuthHeaders();
      if (authHeaders.Authorization) {
        try {
          const params = new URLSearchParams({ action: 'list_broadcasts' });
          if (madrasah?.id && isValidUUID(madrasah.id)) {
            params.set('institution_id', madrasah.id);
          }
          const res = await fetch(`/api/awaj?${params.toString()}`, {
            headers: authHeaders
          });
          if (res.ok) {
            const resJson = await res.json();
            if (Array.isArray(resJson.broadcasts)) {
              data = resJson.broadcasts;
              refundTxs = Array.isArray(resJson.refundTransactions) ? resJson.refundTransactions : [];
              if (typeof resJson.balance === 'number') {
                setWalletBalance(resJson.balance);
              }
            }
          }
        } catch (backendErr) {
          console.warn('Backend list_broadcasts fallback:', backendErr);
        }
      }

      if (!data) {
        let query = supabase
          .from('voice_broadcasts')
          .select('*, voice_templates(title)')
          .gte('created_at', fifteenDaysAgo.toISOString());
        
        // For super admins, show all history if they are in the super admin panel (madrasah.id is 'super_admin')
        // Otherwise filter by institution
        if (!isSuperAdmin || (madrasah && isValidUUID(madrasah.id))) {
          if (madrasah?.id && isValidUUID(madrasah.id)) {
            query = query.eq('institution_id', madrasah.id);
          }
        }
        
        const { data: localData } = await query.order('created_at', { ascending: false }).limit(200);
        data = localData || null;
      }

      if (data) {
        if (!refundTxs) {
          let instIdToFilter = madrasah?.id;
          let txQuery = supabase.from('transactions').select('transaction_id, amount').eq('module', 'voice').eq('type', 'credit');
          if (instIdToFilter && isValidUUID(instIdToFilter)) {
            txQuery = txQuery.eq('institution_id', instIdToFilter);
          }
          const { data: localRefundTxs } = await txQuery;
          refundTxs = localRefundTxs || [];
        }

        const refundMap: { [campId: string]: number } = {};
        if (refundTxs) {
          refundTxs.forEach(tx => {
            if (tx.transaction_id && tx.transaction_id.startsWith('REFUND_CAMP_')) {
              const campId = tx.transaction_id.replace('REFUND_CAMP_', '');
              refundMap[campId] = (refundMap[campId] || 0) + Number(tx.amount || 0);
            }
          });
        }

        const mappedData = data.map(item => {
          let totalTxRefund = refundMap[item.provider_campaign_id] || 0;
          if (item.retries && Array.isArray(item.retries)) {
            item.retries.forEach((rId: string) => {
              if (refundMap[rId]) totalTxRefund += refundMap[rId];
            });
          }
          const estCost = Number(item.estimated_cost || 0);
          const rawRefund = Number(item.refunded_amount || 0);
          const effectiveRefund = Math.min(estCost, Math.max(0, rawRefund));
          return {
            ...item,
            refunded_amount: effectiveRefund
          };
        });

        setBroadcastHistory(mappedData);
      }
      
      // Track results for pending/sending broadcasts and auto-check completed refunds
      if (data) {
        // Throttled refund checks: past 24 hours only, max 3 items, sequential execution
        const oneDayAgo = new Date();
        oneDayAgo.setHours(oneDayAgo.getHours() - 24);

        const eligibleForRefund = data
          .filter(b => (b.status === 'completed' || b.status === 'failed') && !b.is_refunded && (!b.created_at || new Date(b.created_at) >= oneDayAgo))
          .slice(0, 3);

        for (const broadcast of eligibleForRefund) {
          const activeCampaignId = (broadcast.retries && broadcast.retries.length > 0) 
            ? broadcast.retries[broadcast.retries.length - 1] 
            : broadcast.provider_campaign_id;
          if (activeCampaignId) {
            await handleClaimRefundAuto(broadcast.id, activeCampaignId);
          }
        }

        data.filter(b => b.status === 'sending' || b.status === 'pending').forEach(async (broadcast) => {
          // Track the latest campaign (either the original or the latest retry)
          const activeCampaignId = (broadcast.retries && broadcast.retries.length > 0) 
            ? broadcast.retries[broadcast.retries.length - 1] 
            : broadcast.provider_campaign_id;
            
          if (!activeCampaignId) return;
          try {
            const trackHeaders = await getAuthHeaders();
            const response = await fetch(`/api/awaj/broadcast/${activeCampaignId}`, { headers: trackHeaders });
            if (response.ok) {
              const result = await response.json();
              // Map Awaj status to our internal status
              let newStatus = broadcast.status; // Default to current status if unknown
              const providerStatus = (result.broadcast?.status || result.status || result.state || '').toLowerCase();
              
              if (['pending', 'queued', 'scheduled'].includes(providerStatus)) {
                newStatus = 'pending';
              } else if (['sending', 'processing', 'running', 'broadcasting'].includes(providerStatus)) {
                newStatus = 'sending';
              } else if (['failed', 'error', 'cancelled'].includes(providerStatus)) {
                newStatus = 'failed';
              } else if (['completed', 'done', 'success', 'complete', 'finished', 'finished_success'].includes(providerStatus)) {
                newStatus = 'completed';
              }

              if (newStatus !== broadcast.status) {
                if (trackHeaders.Authorization) {
                  await fetch('/api/awaj', {
                    method: 'POST',
                    headers: {
                      ...trackHeaders,
                      'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                      action: 'update_broadcast',
                      id: broadcast.id,
                      status: newStatus
                    })
                  });
                } else {
                  await supabase.from('voice_broadcasts').update({ status: newStatus }).eq('id', broadcast.id);
                }
                
                if (newStatus === 'completed' || newStatus === 'failed') {
                   handleClaimRefundAuto(broadcast.id, activeCampaignId);
                }
                
                // Refresh history if status changed
                fetchHistory(true);
              }
            }
          } catch (error) {
            console.error('Error tracking broadcast result:', error);
          }
        });
      }
    } catch (error) {
      console.error('Error in fetchHistory:', error);
    } finally {
      isFetchingHistoryRef.current = false;
      setLoading(false);
    }
  };

  // Background polling for pending/sending broadcasts
  useEffect(() => {
    if (!madrasah && !isSuperAdmin) return;
    
    const pollInterval = setInterval(() => {
      const hasPending = broadcastHistory.some(b => b.status === 'sending' || b.status === 'pending');
      if (hasPending || activeTab === 'history') {
        if (!isFetchingHistoryRef.current) {
          fetchHistory(true);
        }
      }
    }, 25000); // Every 25 seconds instead of 7s

    return () => clearInterval(pollInterval);
  }, [madrasah?.id, broadcastHistory, activeTab]);

  const extractPhoneFromLog = (log: any) => {
    if (!log) return null;
    let p = log.phoneNumber || log.phone || log.number || log.to || log.msisdn || log.recipient || log.mobile || log.destination || log.phone_number || log.to_number || log.receiver || log.phone_no || log.mobile_no || log.to_msisdn || log.to_mobile;
    
    if (!p) {
      for (const key in log) {
        if (typeof log[key] === 'string' && log[key].replace(/[^0-9]/g, '').length >= 10) {
          p = log[key];
          break;
        }
      }
    }
    return p;
  };

  const handleRetryFailed = async (broadcast: any, failedLogs: any[]) => {
    if (!failedLogs.length) return;
    
    // Check if broadcast is still running, has pending/ringing calls, partial fetch failure, or is in cooling period
    const pendingCallStatuses = ['pending', 'sending', 'processing', 'queued', 'calling', 'ringing', 'dialing', 'in_progress', 'in-progress'];
    const detailCalls = historyDetails ? extractCallLogs(historyDetails) : [];
    const hasPendingDetailLogs = detailCalls.some((log: any) =>
      pendingCallStatuses.includes(String(log?.status || log?.state || log?.call_status || '').toLowerCase().trim())
    );
    const providerStatus = String(historyDetails?.broadcast?.status || historyDetails?.status || historyDetails?.state || '').toLowerCase();
    const isProviderRunning = ['sending', 'pending', 'processing', 'running', 'queued', 'scheduled', 'broadcasting'].includes(providerStatus);
    const isBroadcastRunning = ['sending', 'pending', 'processing', 'running', 'queued', 'scheduled', 'broadcasting'].includes(String(broadcast?.status || '').toLowerCase()) || isProviderRunning || hasPendingDetailLogs;

    const candidateTimestamps = [
      new Date(broadcast?.created_at || 0).getTime(),
      broadcast?.updated_at ? new Date(broadcast.updated_at).getTime() : 0,
      Number(historyDetails?._latestTimestamp || 0),
      Number(retryTimestampsRef.current[broadcast?.id] || 0)
    ].filter((t) => Number.isFinite(t) && t > 0);
    const latestTimestampMs = candidateTimestamps.length > 0 ? Math.max(...candidateTimestamps) : Date.now();
    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - latestTimestampMs) / 1000));
    const remainingWaitSeconds = Math.max(0, 120 - elapsedSeconds);

    if (isBroadcastRunning) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্রডকাস্ট চলমান রয়েছে' : 'Broadcast In Progress',
        message: lang === 'bn' 
          ? 'কল এখনও প্রসেসিং হচ্ছে। টেলিকম সার্ভার থেকে সব কলের রিপোর্ট চূড়ান্ত না হওয়া পর্যন্ত রিট্রাই করা যাবে না।' 
          : 'Broadcast is still in progress. Please wait until all calls are finalized.'
      });
      return;
    }

    if (remainingWaitSeconds > 0) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'চূড়ান্ত রিপোর্টের অপেক্ষা' : 'Waiting For Final Reports',
        message: lang === 'bn'
          ? `টেলিকম সার্ভার থেকে সব কলের চূড়ান্ত রিপোর্ট নিশ্চিত হওয়ার জন্য আরও ${remainingWaitSeconds} সেকেন্ড অপেক্ষা করুন।`
          : `Please wait ${remainingWaitSeconds}s for telecom server final delivery reports before retrying.`
      });
      return;
    }

    // Extract phone numbers from failed logs using a more robust method
    const phoneNumbers = failedLogs.map(log => extractPhoneFromLog(log)).filter(Boolean);
    
    if (!phoneNumbers.length) {
      console.log('Failed logs missing phone numbers:', failedLogs);
      setStatusModal({ show: true, title: 'Error', type: 'error', message: 'No valid phone numbers found to retry.' });
      return;
    }

    setRetryModal({
      show: true,
      broadcast,
      failedLogs,
      voiceId: broadcast.voice_template_id || '',
      senderId: '', // sender_id was removed from DB, user should select from the list in popup
      phoneNumbers
    });
  };

  const [isRetrying, setIsRetrying] = useState(false);

  const executeRetry = async () => {
    if (IS_VOICE_BROADCAST_DISABLED) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্রডকাস্ট বন্ধ আছে' : 'Broadcast Disabled',
        message: lang === 'bn' ? 'ভয়েস কল ব্রডকাস্ট বাটন টি অফ করে রাখা হয়েছে।' : 'Voice call broadcast button is turned off.'
      });
      return;
    }

    const { broadcast, voiceId, senderId, phoneNumbers } = retryModal;
    
    if (!voiceId || !senderId) {
      setStatusModal({ show: true, title: 'Error', type: 'error', message: 'Please select a voice and sender.' });
      return;
    }

    try {
      setIsRetrying(true);
      
      // Find the actual voice name and sender number from the state
      const voice = voices.find(v => v.id?.toString() === voiceId?.toString());
      const sender = senders.find(s => {
        const sId = (s.id || s.callingNumber || s.caller_id || '').toString();
        return sId === senderId?.toString();
      });

      if (!voice || !sender) {
        console.log('Retry Modal Info:', { voiceId, senderId, voicesCount: voices.length, sendersCount: senders.length });
        setStatusModal({ show: true, title: 'Error', type: 'error', message: 'Selected voice template or sender is no longer available.' });
        return;
      }

      const voiceName = voice.provider_voice_name || voice.title || voice.name || voice.voice_name || voice.id;
      let sNumber = (sender.callingNumber || sender.caller_id || sender.number || sender.sender_id || sender.id).toString();

      // For 096 IP telephony numbers, Awaj strictly expects 096... without 88 prefix
      if (sNumber.startsWith('88096')) {
        sNumber = sNumber.replace(/^88/, '');
      } else if (sNumber === '83') {
        sNumber = '09610993084';
      } else if (sNumber === '1') {
        sNumber = '09606990198';
      }

      // Normalize phone numbers: 11 digits (01...) for Awaj API
      const uniqueNormalizedPhoneNumbers = [...new Set(phoneNumbers
        .map(p => {
          if (!p) return '';
          const digits = p.replace(/[^0-9]/g, '');
          if (digits.length === 11 && digits.startsWith('01')) return digits;
          if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
          if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
          return digits;
        })
        .filter(p => p && p.length === 11 && p.startsWith('01')))];

      if (uniqueNormalizedPhoneNumbers.length === 0) {
        throw new Error('No valid 11-digit phone numbers found to retry.');
      }

      // Calculate cost based on normalized subscribers
      const pulses = getPulsesForVoice(voiceId || broadcast.voice_template_id || selectedVoiceId);
      const estimatedCost = uniqueNormalizedPhoneNumbers.length * voiceRate * pulses;

      if (walletBalance < estimatedCost) {
        setStatusModal({
          show: true,
          type: 'balance',
          title: lang === 'bn' ? 'অপর্যাপ্ত ব্যালেন্স' : 'Insufficient Balance',
          message: lang === 'bn' ? `রিচার্জ প্রয়োজন: ${estimatedCost} ৳` : `Recharge needed: ${estimatedCost} ৳`
        });
        return;
      }

      const requestId = crypto.randomUUID();
      const payload = {
        request_id: requestId,
        voice: voiceName, 
        sender: sNumber,
        phone_numbers: uniqueNormalizedPhoneNumbers,
        voices: voice.file_url ? [voice.file_url] : undefined,
        file_url: voice.file_url,
        retry: 1,
        retry_count: 1,
        retries: 1
      };

      console.log('Sending retry payload:', payload);

      const retryBroadcastHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const response = await fetch('/api/awaj/broadcast', {
        method: 'POST',
        headers: retryBroadcastHeaders,
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to send retry broadcast via Awaj API');
      }

      const result = await response.json();
      const campaignId = result.broadcast?.id || result.campaign_id || result.id || result.data?.id || result.data?.campaign_id || result.request_id || requestId;

      // Save to Supabase via authenticated backend endpoint (supports main & branch accounts)
      const currentRetries = broadcast.retries || [];
      const newRetries = [...currentRetries, campaignId];
      const updateHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });

      if (updateHeaders.Authorization) {
        const updateRes = await fetch('/api/awaj', {
          method: 'POST',
          headers: updateHeaders,
          body: JSON.stringify({
            action: 'update_broadcast',
            id: broadcast.id,
            status: 'sending',
            estimated_cost: Number(broadcast.estimated_cost || 0) + estimatedCost,
            retries: newRetries,
            deduct_balance: true,
            deduct_amount: estimatedCost
          })
        });
        const updateJson = await updateRes.json().catch(() => ({}));
        if (!updateRes.ok) {
          throw new Error(updateJson.error || 'Failed to update retry broadcast');
        }
        if (typeof updateJson.balance === 'number') {
          setWalletBalance(updateJson.balance);
        } else {
          setWalletBalance(prev => Math.max(0, prev - estimatedCost));
        }
      } else {
        const { error } = await supabase.from('voice_broadcasts')
          .update({
            status: 'sending',
            estimated_cost: broadcast.estimated_cost + estimatedCost,
            retries: newRetries
          })
          .eq('id', broadcast.id);

        if (error) throw error;

        const { error: deductError } = await supabase.rpc('deduct_balance', {
          p_institution_id: madrasah?.id,
          p_amount: estimatedCost
        });
        
        if (deductError) {
          console.error('Failed to deduct balance:', deductError);
        } else {
          setWalletBalance(prev => prev - estimatedCost);
        }
      }

      retryTimestampsRef.current[broadcast.id] = Date.now();
      setStatusModal({ show: true, title: 'Success', type: 'success', message: `Successfully initiated retry for ${phoneNumbers.length} calls.` });
      setRetryModal({ ...retryModal, show: false });
      fetchHistory();
      if (expandedHistoryId === broadcast.id) {
        handleExpandHistory({ ...broadcast, status: 'sending', retries: newRetries }, true);
      }
      
    } catch (err: any) {
      console.error('Error retrying broadcast:', err);
      setStatusModal({ show: true, title: 'Error', type: 'error', message: err.message || 'Failed to retry broadcast' });
    } finally {
      setIsRetrying(false);
    }
  };

  const handleExpandHistory = async (broadcast: any, forceReload: boolean = false) => {
    if (expandedHistoryId === broadcast.id && !forceReload) {
      setExpandedHistoryId(null);
      setHistoryDetails(null);
      return;
    }
    
    setExpandedHistoryId(broadcast.id);
    setLoadingDetails(true);
    if (!forceReload) {
      setHistoryDetails(null);
    }
    
    if (!broadcast.provider_campaign_id) {
      setHistoryDetails({ error: 'No campaign ID found for this broadcast' });
      setLoadingDetails(false);
      return;
    }

    try {
      // Gather all unique campaign IDs related to this broadcast in chronological order
      const campaignIds = Array.from(
        new Set([broadcast.provider_campaign_id, ...(broadcast.retries || [])].filter(Boolean))
      ) as string[];

      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

      const fetchCampaignWithRetry = async (cid: string, maxRetries = 2) => {
        let lastStatus = 0;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          try {
            const detailHeaders = await getAuthHeaders();
            const resp = await fetch(`/api/awaj/broadcast/${cid}`, { headers: detailHeaders });
            lastStatus = resp.status;
            if (resp.ok) {
              const data = await resp.json();
              data._campaignId = cid;
              return { ok: true, cid, data };
            }
          } catch (e) {
            lastStatus = 0;
          }
          if (attempt < maxRetries) {
            await sleep(400);
          }
        }
        return { ok: false, cid, status: lastStatus };
      };

      const fetchResults: Array<{ ok: boolean; cid: string; data?: any; status?: number }> = [];
      const BATCH_SIZE = 2;
      for (let i = 0; i < campaignIds.length; i += BATCH_SIZE) {
        const batch = campaignIds.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map((cid) => fetchCampaignWithRetry(cid)));
        fetchResults.push(...batchResults);
        if (i + BATCH_SIZE < campaignIds.length) {
          await sleep(150);
        }
      }
      
      const failedCampaignIds = fetchResults.filter(r => !r.ok).map(r => r.cid);
      const validResults = fetchResults.filter(r => r.ok && r.data).map(r => r.data);
      
      if (validResults.length > 0) {
        // Use the LATEST valid retry result for status, state, isComplete, and statusDistribution
        const latestResult = validResults[validResults.length - 1];
        const latestTimestampCandidates = [
          latestResult.broadcast?.created_at,
          latestResult.broadcast?.createdAt,
          latestResult.broadcast?.started_at,
          latestResult.broadcast?.updated_at,
          latestResult.created_at,
          latestResult.createdAt,
          latestResult.updated_at,
          broadcast.updated_at,
          broadcast.created_at
        ]
          .map((d) => (d ? new Date(d).getTime() : 0))
          .filter((t) => Number.isFinite(t) && t > 0);
        const latestTimestampMs = latestTimestampCandidates.length > 0 ? Math.max(...latestTimestampCandidates) : 0;

        let mergedResult: any = {
          ...latestResult,
          broadcast: latestResult.broadcast ? { ...latestResult.broadcast } : undefined,
          status: latestResult.status,
          state: latestResult.state,
          isComplete: latestResult.isComplete,
          statusDistribution: latestResult.statusDistribution,
          _latestCampaignId: latestResult._campaignId,
          _latestTimestamp: latestTimestampMs
        };
        let allCalls: any[] = [];
        
        validResults.forEach(res => {
          const extracted = extractCallLogs(res);
          allCalls = [...allCalls, ...extracted];
        });
        
        // Deduplicate calls by phone in chronological order while preserving answered/success entries
        const cleanPhoneForDeduplication = (phoneStr: string) => {
          if (!phoneStr) return '';
          let digits = phoneStr.replace(/[^0-9]/g, '');
          if (digits.startsWith('880')) {
            digits = digits.substring(2);
          }
          if (digits.startsWith('01') && digits.length === 11) {
            return digits;
          }
          if (digits.startsWith('1') && digits.length === 10) {
            return '0' + digits;
          }
          return digits;
        };

        const answeredSuccessStatuses = [
          'answered', 'completed', 'delivered', 'accepted', 'success',
          'picked', 'pickedup', 'picked_up', 'connected', 'complete',
          'finished', 'finished_success', 'picked up'
        ];
        const isCallAnswered = (call: any) => {
          if (!call) return false;
          const status = String(call.status || call.state || call.call_status || '').toLowerCase().trim();
          const rawDuration = call.duration ?? call.billsec ?? call.duration_sec ?? call.talking_time ?? call.seconds ?? 0;
          const duration = Number(rawDuration) || 0;
          return duration > 0 || answeredSuccessStatuses.includes(status);
        };

        const deduplicatedCallsMap = new Map();
        allCalls.forEach(call => {
           let p = extractPhoneFromLog(call);
           if (p) {
             const norm = cleanPhoneForDeduplication(p);
             const key = norm || p;
             const existing = deduplicatedCallsMap.get(key);
             if (existing && isCallAnswered(existing) && !isCallAnswered(call)) {
               return;
             }
             deduplicatedCallsMap.set(key, call);
           }
        });
        
        mergedResult.calls = Array.from(deduplicatedCallsMap.values());
        console.log('Combined and Deduplicated Broadcast Details API Responses:', mergedResult);
        setHistoryDetails(mergedResult);

        // Trigger auto-refund check ONLY ONCE after collecting all results, and only when the latest campaign is fully completed
        try {
          const pendingCallStatuses = ['pending', 'sending', 'processing', 'queued', 'calling', 'ringing', 'dialing', 'in_progress', 'in-progress'];
          const latestProviderStatus = String(latestResult.broadcast?.status || latestResult.status || latestResult.state || '').toLowerCase();
          const latestIsComplete = latestResult.isComplete !== false && (latestResult.statusDistribution?.pending === 0 || latestResult.statusDistribution?.pending === undefined);
          const hasAnyPendingCall = mergedResult.calls.some((call: any) =>
            pendingCallStatuses.includes(String(call?.status || call?.state || call?.call_status || '').toLowerCase().trim())
          );

          if (
            failedCampaignIds.length === 0 &&
            latestIsComplete &&
            !hasAnyPendingCall &&
            ['completed', 'done', 'success', 'complete', 'finished', 'finished_success', 'failed', 'error', 'cancelled'].includes(latestProviderStatus)
          ) {
            handleClaimRefundAuto(broadcast.id, latestResult._campaignId);
          }
        } catch (e) {}

        // Fetch student names to map phone numbers
        const targetInstId = broadcast.institution_id || madrasah?.id;
        if (targetInstId && isValidUUID(targetInstId)) {
          const { data: students } = await supabase
            .from('students')
            .select('student_name, roll, guardian_phone, guardian_phone_2')
            .eq('institution_id', targetInstId);
              
          if (students) {
            console.log(`Fetched ${students.length} students for mapping`);
            const newMap: Record<string, { name: string, roll: string }> = {};
            
            const normalizePhone = (p: string) => {
              if (!p) return '';
              const digits = p.replace(/[^0-9]/g, '');
              if (digits.length === 11 && digits.startsWith('01')) return digits;
              if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
              if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
              return digits;
            };

            students.forEach(s => {
              const info = { name: s.student_name, roll: s.roll ? s.roll.toString() : '' };
              if (s.guardian_phone) {
                const norm = normalizePhone(s.guardian_phone);
                if (norm) newMap[norm] = info;
              }
              if (s.guardian_phone_2) {
                const norm2 = normalizePhone(s.guardian_phone_2);
                if (norm2) newMap[norm2] = info;
              }
            });
            
            // Also map institutions for super admin global broadcasts
            if (isSuperAdmin && allInstitutions.length > 0) {
              allInstitutions.forEach(inst => {
                if (inst.phone) {
                  const norm = normalizePhone(inst.phone);
                  if (norm) newMap[norm] = { name: inst.name, roll: 'ID: ' + inst.id.substring(0, 4) };
                }
              });
            }
            
            setStudentNamesMap(newMap as any);
          }
        }
      } else {
        setHistoryDetails({ error: 'Failed to load details' });
      }
    } catch (err: any) {
      console.error('Error fetching broadcast details:', err);
      setHistoryDetails({ error: err.message || 'Error loading details' });
    } finally {
      setLoadingDetails(false);
    }
  };

  const extractCallLogs = (details: any) => {
    if (!details) return [];
    if (Array.isArray(details)) return details;
    if (details.calls && Array.isArray(details.calls)) return details.calls;
    if (details.logs && Array.isArray(details.logs)) return details.logs;
    if (details.recipients && Array.isArray(details.recipients)) return details.recipients;
    if (details.data && Array.isArray(details.data)) return details.data;
    if (details.results && Array.isArray(details.results)) return details.results;
    if (details.details && Array.isArray(details.details)) return details.details;
    if (details.broadcast && details.broadcast.calls) return details.broadcast.calls;
    
    // Search for any array in the object that looks like call logs
    for (const key in details) {
      if (Array.isArray(details[key]) && details[key].length > 0 && typeof details[key][0] === 'object') {
        const firstItem = details[key][0];
        if (firstItem.phone || firstItem.number || firstItem.to || firstItem.msisdn || firstItem.recipient || firstItem.mobile || firstItem.destination) {
          return details[key];
        }
      }
    }
    
    // Fallback: return the first array found
    for (const key in details) {
      if (Array.isArray(details[key]) && details[key].length > 0) {
        return details[key];
      }
    }
    
    return [];
  };

  const dropdownVoices = useMemo(() => {
    return voices.filter(v => {
      if ((v.admin_status || v.provider_status) === 'rejected') return false;
      if (broadcastMode === 'gsm_voice') {
        return v.provider_status !== 'internet_only' && Boolean(v.provider_voice_id);
      }
      return true;
    });
  }, [voices, broadcastMode]);

  const isTargetingInstitutions = isSuperAdmin && (targetType === 'all_institutions' || targetType === 'specific_institution');
  const isTargetingAllStudents = !isSuperAdmin && targetType === 'all';

  const handleInternetVoiceBroadcast = async () => {
    if (!canUseInternetVoiceCall) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'পারমিশন নেই' : 'Permission Required',
        message: lang === 'bn'
          ? 'ইন্টারনেট ভয়েস কল ব্যবহারের জন্য সুপার অ্যাডমিন প্যানেল থেকে প্যারেন্ট পোর্টাল এবং লাইভ চ্যাট পারমিশন অ্যাক্টিভ থাকতে হবে।'
          : 'Parent Portal and Live Chat permissions must be enabled from Super Admin panel.'
      });
      return;
    }

    if (!madrasah?.id || !selectedVoiceId) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Info',
        message: lang === 'bn' ? 'অনুগ্রহ করে অনুমোদিত ভয়েস বার্তা এবং প্রাপক নির্বাচন করুন।' : 'Please select an approved voice template and target.'
      });
      return;
    }

    const chosenVoice = voices.find(v => v.id === selectedVoiceId);
    if (!chosenVoice || chosenVoice.admin_status !== 'approved') {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অ্যাপ্রুভাল পেন্ডিং' : 'Approval Required',
        message: lang === 'bn'
          ? 'অ্যাপ্রুভাল পেন্ডিং — সুপার অ্যাডমিন অ্যাপ্রুভাল প্রয়োজন। শুধুমাত্র অনুমোদিত ভয়েস দিয়ে কল পাঠানো যাবে।'
          : 'This voice requires Super Admin approval before broadcasting.'
      });
      return;
    }

    if (targetType === 'class' && !selectedClassId && !isPreSelected) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ক্লাস নির্বাচন করুন' : 'Select Class',
        message: lang === 'bn' ? 'অনুগ্রহ করে একটি শ্রেণি নির্বাচন করুন।' : 'Please select a class.'
      });
      return;
    }

    if (!isOnline) {
      setStatusModal({
        show: true,
        type: 'error',
        title: 'Offline',
        message: lang === 'bn' ? 'ইন্টারনেট ভয়েস কল পাঠাতে ইন্টারনেট সংযোগ প্রয়োজন।' : 'Internet connection is required.'
      });
      return;
    }

    setIsBroadcasting(true);
    try {
      let accessToken = await getFreshAccessToken();

      const payload: Record<string, any> = {
        institution_id: madrasah.id,
        voice_template_id: chosenVoice.id,
        title: internetCallTitle.trim() || chosenVoice.title || (lang === 'bn' ? 'প্রতিষ্ঠান থেকে জরুরি ভয়েস কল' : 'Institution Voice Alert'),
        body: internetCallBody.trim() || (lang === 'bn'
          ? `${madrasah.name} থেকে "${chosenVoice.title}" ভয়েস বার্তা এসেছে। রিসিভ করে শুনুন।`
          : `Voice message "${chosenVoice.title}" from ${madrasah.name}.`)
      };

      if (isPreSelected) {
        payload.student_ids = preSelectedStudentIds;
      } else if (targetType === 'class') {
        payload.class_id = selectedClassId;
      } else if (targetType === 'all' || isTargetingInstitutions) {
        payload.target_all_students = true;
      } else if (targetType === 'teachers') {
        const teacherPhones = teachers.map(t => t.phone).filter(Boolean);
        if (teacherPhones.length === 0) {
          throw new Error(lang === 'bn' ? 'শিক্ষকদের কোনো ফোন নম্বর পাওয়া যায়নি।' : 'No teacher phone numbers found.');
        }
        payload.target_phones = teacherPhones;
      }

      const payloadJson = JSON.stringify(payload);
      const sendBroadcastRequest = (token: string) =>
        fetch('/api/call?action=broadcast_internet_voice_call', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: payloadJson
        });

      let res = await sendBroadcastRequest(accessToken);

      if (res.status === 401) {
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
        if (refreshError || !refreshed?.session?.access_token) {
          throw new Error('আপনার লগইন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে লগআউট করে পুনরায় লগইন করুন।');
        }
        accessToken = refreshed.session.access_token;
        res = await sendBroadcastRequest(accessToken);
      }

      if (res.status === 401) {
        throw new Error('আপনার লগইন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে লগআউট করে পুনরায় লগইন করুন।');
      }

      const resJson = await res.json().catch(() => ({}));
      if (!res.ok || !resJson.success) {
        throw new Error(resJson.error || (lang === 'bn' ? 'ইন্টারনেট ভয়েস কল পাঠানো যায়নি।' : 'Failed to send internet voice call.'));
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'ইন্টারনেট ভয়েস কল সফল হয়েছে!' : 'Internet Voice Call Sent!',
        message: lang === 'bn'
          ? `মোট ${resJson.total_targets || 0} জন অভিভাবকের অ্যাকাউন্টে ভয়েস বার্তা পাঠানো হয়েছে এবং ${resJson.pushed_devices_count || 0} টি ডিভাইসে রিয়েল-টাইম কল পুশ হয়েছে। (খরচ: ০ টাকা / ফ্রি)`
          : `Sent to ${resJson.total_targets || 0} targets (${resJson.pushed_devices_count || 0} devices pushed via Internet, 0 BDT cost).`
      });
      setInternetCallTitle('');
      setInternetCallBody('');
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'কল পাঠানো ব্যর্থ' : 'Broadcast Failed',
        message: err?.message || 'Error sending internet voice call.'
      });
    } finally {
      setIsBroadcasting(false);
    }
  };

  const handleBroadcast = async () => {
    if (broadcastMode === 'internet_voice') {
      await handleInternetVoiceBroadcast();
      return;
    }

    if (IS_VOICE_BROADCAST_DISABLED) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্রডকাস্ট বন্ধ আছে' : 'Broadcast Disabled',
        message: lang === 'bn' ? 'ভয়েস কল ব্রডকাস্ট বাটন টি অফ করে রাখা হয়েছে। পরবর্তীতে নির্দেশ দিলে আবার চালু করা হবে।' : 'Voice call broadcast button is turned off.'
      });
      return;
    }

    if (!madrasah || !selectedVoiceId || (!selectedClassId && targetType === 'class' && !isPreSelected && !isTargetingInstitutions && !isTargetingAllStudents) || (targetType === 'teachers' && teachers.length === 0) || !selectedSenderId) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Info',
        message: lang === 'bn' ? 'অনুগ্রহ করে ভয়েস, সেন্ডার আইডি এবং লক্ষ্য নির্বাচন করুন।' : 'Please select a voice, sender ID, and target.'
      });
      return;
    }
    
    // Get count
    let count = 0;
    if (isTargetingInstitutions) {
      if (targetType === 'all_institutions') {
        count = allInstitutions.length;
      } else {
        count = selectedInstitutionIds.length; // Specific institutions
      }
    } else if (isPreSelected) {
      count = preSelectedStudentIds.length;
    } else if (targetType === 'teachers') {
      count = teachers.length;
    } else if (isTargetingAllStudents) {
      let q = supabase.from('students').select('*', { count: 'exact', head: true }).eq('institution_id', madrasah.id);
      if (isAdvanceOrHistorical && targetYearId) {
        q = q.eq('academic_year_id', targetYearId);
      } else if (targetYearId) {
        q = q.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
      }
      if ((window as any)._hasIsActive !== false) q = q.eq('is_active', true);
      const { count: c } = await q;
      count = c || 0;
    } else {
      let q = supabase.from('students').select('*', { count: 'exact', head: true }).eq('class_id', selectedClassId);
      if (isAdvanceOrHistorical && targetYearId) {
        q = q.eq('academic_year_id', targetYearId);
      } else if (targetYearId) {
        q = q.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
      }
      if ((window as any)._hasIsActive !== false) q = q.eq('is_active', true);
      const { count: c } = await q;
      count = c || 0;
    }

    if (count === 0) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'লক্ষ্য পাওয়া যায়নি' : 'No Targets',
        message: lang === 'bn' ? 'কোনো লক্ষ্য পাওয়া যায়নি।' : 'No targets found.'
      });
      return;
    }

    const pulses = getPulsesForVoice(selectedVoiceId);
    const estimatedCost = count * voiceRate * pulses;

    if (!isSuperAdmin && walletBalance < estimatedCost) {
      setStatusModal({
        show: true,
        type: 'balance',
        title: lang === 'bn' ? 'ব্যালেন্স শেষ!' : 'Out of Balance!',
        message: lang === 'bn' ? `ব্যালেন্স পর্যাপ্ত নয়। আনুমানিক খরচ: ${estimatedCost} টাকা। বর্তমান ব্যালেন্স: ${walletBalance} টাকা।` : `Insufficient balance. Estimated cost: ${estimatedCost} BDT. Current balance: ${walletBalance} BDT.`
      });
      return;
    }

    setIsBroadcasting(true);
    try {
      if (!isOnline) {
        setStatusModal({
          show: true,
          type: 'error',
          title: 'Offline',
          message: 'Internet required to send voice broadcast.'
        });
        setIsBroadcasting(false);
        return;
      }

      // Determine target class name
      let targetClassName = null;
      if (!isTargetingInstitutions && !isPreSelected) {
        if (targetType === 'teachers') {
          targetClassName = lang === 'bn' ? 'সকল শিক্ষক' : 'All Teachers';
        } else if (isTargetingAllStudents) {
          targetClassName = lang === 'bn' ? 'সকল শিক্ষার্থী' : 'All Students';
        } else {
          const cls = classes.find(c => c.id === selectedClassId);
          if (cls) targetClassName = cls.class_name;
        }
      } else if (isPreSelected) {
        targetClassName = 'Selected Students';
      } else if (isTargetingInstitutions) {
        targetClassName = targetType === 'all_institutions' ? 'All Institutions' : 'Selected Institutions';
      }

      // Get phone numbers
      let phoneNumbers: string[] = [];
      if (isTargetingInstitutions) {
        if (targetType === 'all_institutions') {
          phoneNumbers = allInstitutions.map(inst => inst.phone);
        } else {
          phoneNumbers = allInstitutions.filter(inst => selectedInstitutionIds.includes(inst.id)).map(inst => inst.phone);
        }
      } else if (targetType === 'teachers') {
        phoneNumbers = teachers.map(t => t.phone).filter(p => !!p);
      } else {
        let students: any[] = [];
        if (isPreSelected) {
          let q = supabase.from('students').select('guardian_phone, guardian_phone_2').in('id', preSelectedStudentIds);
          if ((window as any)._hasIsActive !== false) q = q.eq('is_active', true);
          const { data, error } = await q;
          if (error) throw error;
          students = data || [];
        } else if (isTargetingAllStudents) {
          let q = supabase.from('students').select('guardian_phone, guardian_phone_2').eq('institution_id', madrasah.id);
          if (isAdvanceOrHistorical && targetYearId) {
            q = q.eq('academic_year_id', targetYearId);
          } else if (targetYearId) {
            q = q.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
          }
          if ((window as any)._hasIsActive !== false) q = q.eq('is_active', true);
          const { data, error } = await q;
          if (error) throw error;
          students = data || [];
        } else {
          let q = supabase.from('students').select('guardian_phone, guardian_phone_2').eq('class_id', selectedClassId);
          if (isAdvanceOrHistorical && targetYearId) {
            q = q.eq('academic_year_id', targetYearId);
          } else if (targetYearId) {
            q = q.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
          }
          if ((window as any)._hasIsActive !== false) q = q.eq('is_active', true);
          const { data, error } = await q;
          if (error) throw error;
          students = data || [];
        }
        
        phoneNumbers = students.map(s => s.guardian_phone).filter(p => !!p);
      }
      
      // Normalize phone numbers: 11 digits (01...) for Awaj API
      const bnToEn = (str: string) => {
        const numbers: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
        return str.replace(/[০-৯]/g, match => numbers[match]);
      };
      
      const normalizedPhoneNumbers = phoneNumbers
        .map(phone => {
          if (!phone) return '';
          const enPhone = bnToEn(String(phone));
          const digits = enPhone.replace(/[^0-9]/g, '');
          if (digits.length === 11 && digits.startsWith('01')) return digits;
          if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
          if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
          return digits;
        })
        .filter(p => p && p.length === 11 && p.startsWith('01'));
      
      // De-duplicate phone numbers
      const uniqueNormalizedPhoneNumbers = [...new Set(normalizedPhoneNumbers)];
      const finalCount = uniqueNormalizedPhoneNumbers.length;
      const pulses = getPulsesForVoice(selectedVoiceId);
      const finalEstimatedCost = finalCount * voiceRate * pulses;
      
      if (finalCount === 0) {
        throw new Error('No valid 11-digit phone numbers (01...) found.');
      }

      if (!isSuperAdmin && walletBalance < finalEstimatedCost) {
        throw new Error(lang === 'bn' ? `ব্যালেন্স পর্যাপ্ত নয়। খরচ: ${finalEstimatedCost} টাকা।` : `Insufficient balance. Estimated cost: ${finalEstimatedCost} BDT.`);
      }

      // Get the selected template to get the awaj_voice_id or file_url
      const voice = voices.find(v => v.id === selectedVoiceId);
      if (!voice) throw new Error('Selected voice not found.');

      if (voice.provider_status === 'internet_only' || !voice.provider_voice_id) {
        throw new Error(lang === 'bn'
          ? 'এই ভয়েসটি শুধুমাত্র ফ্রি ইন্টারনেট ভয়েস কলের জন্য। ডিরেক্ট মোবাইল (GSM) কলে পাঠাতে হলে জিএসএম ডিরেক্ট কল মোডে আপলোড করুন।'
          : 'This voice is for Free Internet Voice Call only. Please upload a GSM Direct Call voice.');
      }

      if (!canApproveVoice) {
        const voiceStatus = voice.admin_status || voice.provider_status || 'approved';
        if (voiceStatus !== 'approved') {
          throw new Error(lang === 'bn' 
            ? 'এই ভয়েস বার্তাটি এখনো পেন্ডিং আছে। এডমিন বা ম্যানেজার অনুমোদন করার পরেই ব্রডকাস্ট করা সম্ভব।' 
            : 'This voice message is pending Admin/Manager approval.');
        }
      }

      // 1. Send to Awaj Digital API
      const requestId = crypto.randomUUID();
      
      // Find the actual sender object to get the calling number
      const senderObj = senders.find(s => 
        (s.id && s.id.toString() === selectedSenderId.toString()) || 
        (s.callingNumber && s.callingNumber.toString() === selectedSenderId.toString()) || 
        (s.caller_id && s.caller_id.toString() === selectedSenderId.toString())
      );
      
      // Documentation says 'sender' must be the active caller sender number (e.g. 09610993084)
      let sNumber = senderObj ? (senderObj.callingNumber || senderObj.caller_id || senderObj.id).toString() : selectedSenderId.toString();
      
      // For 096 IP telephony numbers, Awaj strictly expects 096... without 88 prefix
      if (sNumber.startsWith('88096')) {
        sNumber = sNumber.replace(/^88/, '');
      } else if (sNumber === '83') {
        sNumber = '09610993084';
      } else if (sNumber === '1') {
        sNumber = '09606990198';
      }
      
      // Voice name: Awaj Standard Broadcast API strictly requires the registered voice NAME (never a numeric ID)
      const preferredVoiceKey = voice.provider_voice_name || voice.title || voice.name || voice.voice_name || voice.provider_voice_id;

      const payload = {
        request_id: requestId,
        voice: preferredVoiceKey, 
        voice_name: voice.provider_voice_name || voice.title,
        voice_id: voice.provider_voice_id || voice.id,
        provider_voice_id: voice.provider_voice_id,
        provider_voice_name: voice.provider_voice_name,
        voice_template_id: voice.id,
        title: voice.title,
        sender: sNumber,
        phone_numbers: uniqueNormalizedPhoneNumbers,
        voices: voice.file_url ? [voice.file_url] : undefined,
        file_url: voice.file_url,
        retry: 1,
        retry_count: 1,
        retries: 1
      };

      console.log('Sending broadcast payload (strictly following docs):', { ...payload, phone_numbers: `[${uniqueNormalizedPhoneNumbers.length} numbers]` });

      const broadcastHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const response = await fetch('/api/awaj/broadcast', {
        method: 'POST',
        headers: broadcastHeaders,
        body: JSON.stringify({
          ...payload,
          phone_numbers: uniqueNormalizedPhoneNumbers
        })
      });

      if (!response.ok) {
        let errorMessage = 'Failed to send broadcast via Awaj API';
        try {
          const errorData = await response.json();
          errorMessage = errorData.error || errorData.message || errorMessage;
          if (errorData.details) {
            const details = typeof errorData.details === 'string' ? errorData.details : JSON.stringify(errorData.details);
            errorMessage += ` - ${details}`;
          }
        } catch (e) {
          // If response is not JSON
        }
        throw new Error(errorMessage);
      }

      const result = await response.json();
      console.log('Broadcast creation result:', result);
      const campaignId = result.broadcast?.id || result.campaign_id || result.id || result.data?.id || result.data?.campaign_id || result.request_id || requestId;

      // 2. Save to Supabase & deduct balance via authenticated backend endpoint (immune to branch RLS)
      let saveInstId = madrasah.id;
      const recordHeaders = await getAuthHeaders({ 'Content-Type': 'application/json' });

      if (recordHeaders.Authorization) {
        const recordRes = await fetch('/api/awaj', {
          method: 'POST',
          headers: recordHeaders,
          body: JSON.stringify({
            action: 'record_broadcast',
            institution_id: saveInstId,
            voice_template_id: selectedVoiceId,
            target_type: 'students',
            target_class_name: targetClassName,
            total_numbers: finalCount,
            estimated_cost: finalEstimatedCost,
            provider_campaign_id: campaignId,
            status: 'sending',
            deduct_balance: true,
            deduct_amount: finalEstimatedCost
          })
        });
        const recordJson = await recordRes.json().catch(() => ({}));
        if (!recordRes.ok) {
          throw new Error(recordJson.error || 'Failed to record voice broadcast');
        }
        if (typeof recordJson.balance === 'number') {
          setWalletBalance(recordJson.balance);
        }
      } else {
        if (isSuperAdmin && !isValidUUID(saveInstId)) {
          const { data: sysInst } = await supabase.from('institutions').select('id').eq('name', 'SYSTEM_GLOBAL_INTERNAL').limit(1);
          if (sysInst && sysInst.length > 0) {
            saveInstId = sysInst[0].id;
          }
        }

        const { error } = await supabase.from('voice_broadcasts').insert({
          institution_id: saveInstId,
          voice_template_id: selectedVoiceId,
          target_type: 'students',
          target_class_name: targetClassName,
          total_numbers: finalCount,
          estimated_cost: finalEstimatedCost,
          provider_campaign_id: campaignId,
          status: 'sending'
        });

        if (error) throw error;

        const { error: deductError } = await supabase.rpc('deduct_balance', {
          p_institution_id: saveInstId,
          p_amount: finalEstimatedCost
        });
        
        if (deductError) throw deductError;
      }

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল' : 'Success',
        message: lang === 'bn' ? 'ব্রডকাস্ট সফলভাবে শুরু হয়েছে!' : 'Broadcast started successfully!'
      });
      setSelectedClassId('');
      setSelectedVoiceId('');
      fetchWalletBalance();
      triggerRefresh();
      fetchHistory(); // Refresh history
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    } finally {
      setIsBroadcasting(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let recorderOptions: MediaRecorderOptions | undefined;
      let recordedMimeType = 'audio/webm';
      const mediaRecorder = recorderOptions ? new MediaRecorder(stream, recorderOptions) : new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const blobType = mediaRecorder.mimeType || recordedMimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: blobType });
        const recordedFile = new File([audioBlob], `recorded_voice_${Date.now()}.webm`, { type: blobType });
        setUploadFile(recordedFile);
        stream.getTracks().forEach(track => track.stop());
      };

      mediaRecorder.start(200);
      setIsRecording(true);
      setRecordingTime(0);

      timerRef.current = setInterval(() => {
        setRecordingTime(prev => prev + 1);
      }, 1000);
    } catch (err: any) {
      console.error('Error accessing microphone:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'মাইক্রোফোন সমস্যা' : 'Microphone Error',
        message: lang === 'bn' ? 'মাইক্রোফোন এক্সেস পাওয়া যায়নি। অনুগ্রহ করে পারমিশন চেক করুন।' : 'Microphone access denied. Please check permissions.'
      });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const handleVoiceUpload = async () => {
    if (!madrasah || !uploadName.trim() || !uploadFile) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Form',
        message: lang === 'bn' ? 'অনুগ্রহ করে ভয়েসের শিরোনাম দিন এবং অডিও ফাইল নির্বাচন বা রেকর্ড করুন।' : 'Please provide a voice title and select or record an audio file.'
      });
      return;
    }

    const validExts = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'webm', 'flac', 'mpeg', 'mp4'];
    const fileExtLower = (uploadFile.name.split('.').pop() || '').toLowerCase();
    const isAudioType = uploadFile.type ? uploadFile.type.startsWith('audio/') : false;

    if (!isAudioType && !validExts.includes(fileExtLower)) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ভুল ফাইল' : 'Invalid File',
        message: lang === 'bn' ? 'দয়া করে একটি সঠিক অডিও ফাইল (MP3, WAV, OGG, M4A, AAC, WebM, FLAC) সিলেক্ট করুন।' : 'Please select a valid audio file (MP3, WAV, OGG, M4A, AAC, WebM, FLAC).'
      });
      return;
    }

    setIsUploading(true);
    try {
      const base64Audio = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('অডিও ফাইল পড়তে সমস্যা হয়েছে'));
        reader.readAsDataURL(uploadFile);
      });

      const cleanTitle = uploadName.trim();
      const encodedName = encodeURIComponent(cleanTitle);
      const uploadHeaders = await getAuthHeaders({
        'Content-Type': 'application/json',
        'X-Voice-Name': encodedName
      });
      const response = await fetch(`/api/voices/upload?name=${encodedName}`, {
        method: 'POST',
        headers: uploadHeaders,
        body: JSON.stringify({
          name: cleanTitle,
          voice_name: cleanTitle,
          title: cleanTitle,
          audio_base64: base64Audio,
          filename: uploadFile.name,
          institution_id: madrasah.id,
          upload_mode: 'gsm',
          duration: originalDuration
        })
      });

      const resData = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(resData.message || resData.error || (lang === 'bn' ? 'ভয়েস ফাইল আপলোড করতে সমস্যা হয়েছে।' : 'Failed to upload voice audio.'));
      }

      const audioUrl = resData.file_url || resData.preview_url || resData.url || resData.data?.file_url || resData.data?.url || '';
      const providerVoiceId = resData.id || resData.voice_id || resData.data?.id || resData.result?.id || '';
      const providerVoiceName = resData.name || resData.title || cleanTitle;
      const initialStatus = isSuperAdmin ? 'approved' : 'pending';
      const initialProviderStatus = initialStatus;

      let newVoiceRecord = resData.voice_template;
      if (newVoiceRecord) {
        if (!newVoiceRecord.file_url) newVoiceRecord.file_url = audioUrl;
        if (!newVoiceRecord.duration) newVoiceRecord.duration = originalDuration;
      }

      // Fallback: if not saved by backend endpoint, save directly
      if (!newVoiceRecord) {
        const { data: dbItem, error: dbError } = await supabase.from('voice_templates').insert({
          institution_id: madrasah.id,
          title: cleanTitle,
          file_url: audioUrl,
          admin_status: initialStatus,
          provider_status: initialProviderStatus,
          provider_voice_name: providerVoiceName,
          provider_voice_id: providerVoiceId ? String(providerVoiceId) : null,
          duration: originalDuration
        }).select().single();

        if (dbError) {
          console.warn('Direct template save warning:', dbError.message);
        } else if (dbItem) {
          newVoiceRecord = dbItem;
          if (initialStatus === 'pending') {
            getAuthHeaders({ 'Content-Type': 'application/json' })
              .then((authHeaders) =>
                fetch('/api/call', {
                  method: 'POST',
                  headers: authHeaders,
                  body: JSON.stringify({
                    action: 'notify_super_admin_pending_voice',
                    institution_id: madrasah.id,
                    institution_name: madrasah.name,
                    voice_id: dbItem.id,
                    voice_title: cleanTitle,
                  }),
                })
              )
              .catch(() => {});
          }
        }
      }

      if (!newVoiceRecord) {
        newVoiceRecord = {
          id: crypto.randomUUID(),
          institution_id: madrasah.id,
          title: cleanTitle,
          file_url: audioUrl,
          admin_status: initialStatus,
          provider_status: initialStatus,
          provider_voice_name: providerVoiceName,
          provider_voice_id: providerVoiceId ? String(providerVoiceId) : null,
          duration: originalDuration,
          created_at: new Date().toISOString()
        };
      }

      // Immediately add to local state so user sees it right away!
      setVoices(prev => [newVoiceRecord, ...prev.filter(v => v.id !== newVoiceRecord.id)]);

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল' : 'Success',
        message: canApproveVoice 
          ? (lang === 'bn' ? 'ভয়েস সফলভাবে সংরক্ষিত ও সরাসরি অনুমোদন হয়েছে।' : 'Voice uploaded and approved.')
          : (lang === 'bn' ? 'ভয়েস সফলভাবে সংরক্ষিত হয়েছে! এটি এখন পেন্ডিং অবস্থায় আছে। এডমিন / ম্যানেজার অনুমোদন দিলেই ব্রডকাস্টে ব্যবহার করা যাবে।' : 'Voice uploaded successfully! Pending approval from Admin / Manager.')
      });

      setUploadName('');
      setUploadFile(null);
      setRecordingTime(0);
      setPreviewSpeed(1.0);
      setPreviewAudioPlaying(false);
      setShowUploadModal(false);
      fetchVoices();
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleApproveVoice = async (voiceId: string) => {
    try {
      let isSuccess = false;
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'approve_voice', id: voiceId, voice_id: voiceId })
        });
        if (res.ok) {
          isSuccess = true;
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to approve voice');
        }
      } else {
        const { error } = await supabase.from('voice_templates').update({
          admin_status: 'approved',
          provider_status: 'approved'
        }).eq('id', voiceId);
        if (error) throw error;
        isSuccess = true;
      }

      if (isSuccess) {
        setStatusModal({
          show: true,
          type: 'success',
          title: lang === 'bn' ? 'সফল' : 'Success',
          message: lang === 'bn' ? 'ভয়েস সফলভাবে অনুমোদন করা হয়েছে।' : 'Voice approved successfully.'
        });
        fetchVoices();
      }
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    }
  };

  const handleRejectVoice = async (voiceId: string) => {
    try {
      let isSuccess = false;
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ action: 'reject_voice', id: voiceId, voice_id: voiceId })
        });
        if (res.ok) {
          isSuccess = true;
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to reject voice');
        }
      } else {
        const { error } = await supabase.from('voice_templates').update({
          admin_status: 'rejected',
          provider_status: 'rejected'
        }).eq('id', voiceId);
        if (error) throw error;
        isSuccess = true;
      }

      if (isSuccess) {
        setStatusModal({
          show: true,
          type: 'success',
          title: lang === 'bn' ? 'সফল' : 'Success',
          message: lang === 'bn' ? 'ভয়েসটি বাতিল করা হয়েছে।' : 'Voice rejected successfully.'
        });
        fetchVoices();
      }
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    }
  };

  useEffect(() => {
    let interval: any;
    if (isWaitingPayment && pendingTrxId) {
      interval = setInterval(async () => {
        const { data, error } = await supabase
          .from('transactions')
          .select('status')
          .eq('id', pendingTrxId)
          .single();
        
        if (data?.status === 'approved') {
          setIsWaitingPayment(false);
          setPendingTrxId(null);
          setStatusModal({
            show: true,
            type: 'success',
            title: lang === 'bn' ? 'রিচার্জ সফল' : 'Recharge Successful',
            message: lang === 'bn' ? 'আপনার পেমেন্ট সফলভাবে যাচাই করা হয়েছে।' : 'Your payment has been successfully verified.'
          });
          fetchWalletBalance();
          fetchUserTransactions();
          if (triggerRefresh) triggerRefresh();
        } else if (data?.status === 'rejected') {
          setIsWaitingPayment(false);
          setPendingTrxId(null);
          setStatusModal({
            show: true,
            type: 'error',
            title: lang === 'bn' ? 'পেমেন্ট প্রত্যাখ্যান করা হয়েছে' : 'Payment Rejected',
            message: lang === 'bn' ? 'আপনার পেমেন্ট বাতিল করা হয়েছে।' : 'Your payment has been rejected.'
          });
        }
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [isWaitingPayment, pendingTrxId]);

  const handleCopyNumber = (num: string) => {
    const cleanNum = num.replace(/[^0-9]/g, '');
    navigator.clipboard.writeText(cleanNum);
  };

  const handleOpenApp = (method: 'bkash' | 'nagad') => {
    const targetNum = method === 'bkash' ? adminBkash : '';
    const cleanNum = targetNum.replace(/[^0-9]/g, '');
    if (cleanNum) {
      navigator.clipboard.writeText(cleanNum).catch(() => {});
    }

    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    const isAndroid = /android/i.test(ua);
    const isIOS = /iphone|ipad|ipod/i.test(ua);

    if (method === 'bkash') {
      if (isAndroid) {
        window.location.href = 'bkash://';
        setTimeout(() => {
          window.location.href = 'intent://#Intent;package=com.bKash.customerapp;end';
        }, 800);
      } else if (isIOS) {
        window.location.href = 'bkash://';
        setTimeout(() => {
          window.location.href = 'https://apps.apple.com/app/bkash/id1454522436';
        }, 2000);
      } else {
        alert(lang === 'bn' 
          ? `বিকাশ পার্সোনাল নম্বর (${cleanNum || adminBkash}) কপি করা হয়েছে! আপনার মোবাইল থেকে বিকাশ অ্যাপ অথবা *247# ডায়াল করে Send Money করুন।`
          : `bKash personal number (${cleanNum || adminBkash}) copied! Please send money from your mobile app or dial *247#.`
        );
      }
    } else {
      if (isAndroid) {
        window.location.href = 'intent://#Intent;scheme=nagad;package=com.konasl.nagad;end';
      } else if (isIOS) {
        window.location.href = 'nagad://';
        setTimeout(() => {
          window.location.href = 'https://apps.apple.com/app/nagad/id1471844877';
        }, 2000);
      }
    }
  };

  const handleRecharge = async () => {
    if (!madrasah || !rechargeAmount) return;
    setIsRecharging(true);
    try {
      const { data, error } = await supabase.from('transactions').insert({
        institution_id: madrasah.id,
        amount: parseInt(rechargeAmount),
        transaction_id: `PENDING_${Date.now()}`,
        description: `${paymentMethod.toUpperCase()} Voice Recharge Request`,
        type: 'credit',
        status: 'pending',
        module: 'voice',
        metadata: { payment_method: paymentMethod }
      }).select().single();

      if (error) throw error;
      
      setPendingTrxId(data.id);
      setIsWaitingPayment(true);
      setRechargeAmount('');
      setRechargeStep(1);
      fetchUserTransactions();
    } catch (err: any) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ' : 'Failed',
        message: err.message
      });
    } finally {
      setIsRecharging(false);
    }
  };

  const getSelectedClassName = () => {
    const cls = classes.find(c => c.id === selectedClassId);
    return cls ? cls.class_name : (lang === 'bn' ? 'ক্লাস নির্বাচন করুন' : 'Select Class');
  };

  const [showClassDropdown, setShowClassDropdown] = useState(false);
  const [showVoiceDropdown, setShowVoiceDropdown] = useState(false);
  const [showSenderDropdown, setShowSenderDropdown] = useState(false);

  const [showInstitutionDropdown, setShowInstitutionDropdown] = useState(false);

  return (
    <>
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="bg-emerald-600 p-6 rounded-[2.2rem] shadow-premium border border-emerald-100 flex items-center justify-between text-white relative overflow-hidden">
        <div className="absolute top-0 right-0 p-2 opacity-10">
          <Mic size={120} />
        </div>
        <div className="relative z-10">
          <p className="text-[10px] font-black uppercase tracking-[0.2em] opacity-70 mb-1">{t('available_balance', lang)}</p>
          <h3 className="text-4xl font-black flex items-baseline gap-2">
            {walletBalance.toFixed(2)} <span className="text-lg opacity-60">৳</span>
          </h3>
        </div>
        <div className="w-14 h-14 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center border border-white/20">
          <Mic size={28} className="text-white" />
        </div>
      </div>

      {/* Mobile-Responsive Navigation Tabs */}
      <div className="bg-white rounded-2xl sm:rounded-[2.5rem] p-1.5 shadow-bubble border border-slate-100 mb-6 sm:mb-8">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-0.5">
          {availableTabs.map(tab => {
            const isActive = activeTab === tab;
            return (
              <button 
                key={tab} 
                onClick={() => setActiveTab(tab)} 
                className={`flex-1 min-w-[85px] sm:min-w-0 h-11 sm:h-12 rounded-xl sm:rounded-[2rem] font-black text-xs sm:text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer shrink-0 sm:shrink ${
                  isActive 
                    ? 'bg-[#2563EB] text-white shadow-md shadow-blue-500/20' 
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
                }`}
              >
                {tab === 'broadcast' ? <Send size={15} className="shrink-0" /> : 
                 tab === 'templates' ? <Mic size={15} className="shrink-0" /> : 
                 tab === 'history' ? <History size={15} className="shrink-0" /> :
                 <CreditCard size={15} className="shrink-0" />}
                <span className="font-noto truncate">
                  {tab === 'broadcast' ? t('broadcast', lang) : 
                   tab === 'templates' ? t('voice', lang) : 
                   tab === 'history' ? t('history', lang) :
                   t('recharge', lang)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-6">
        {activeTab === 'broadcast' && (
          <div className="space-y-5 animate-in slide-in-from-bottom-5">
            {/* Broadcast Mode Switcher: Zero-Cost Internet Voice Call (only when Parent Portal & Live Chat active) vs Paid GSM Call */}
            {canUseInternetVoiceCall && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setBroadcastMode('gsm_voice')}
                  className={`p-4 rounded-[1.8rem] border-2 text-left transition-all flex items-center gap-3.5 cursor-pointer ${
                    broadcastMode === 'gsm_voice'
                      ? 'bg-blue-50/90 border-blue-500 shadow-md shadow-blue-500/10'
                      : 'bg-white border-slate-100 hover:border-slate-200'
                  }`}
                >
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    broadcastMode === 'gsm_voice' ? 'bg-[#2563EB] text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                  }`}>
                    <PhoneCall size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm font-black font-noto ${broadcastMode === 'gsm_voice' ? 'text-[#1E3A8A]' : 'text-slate-700'}`}>
                        {lang === 'bn' ? 'ডিরেক্ট মোবাইল কল' : 'Direct Mobile Call'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-700 font-noto">
                        {lang === 'bn' ? 'পেইড (জিএসএম)' : 'Paid GSM'}
                      </span>
                    </div>
                    <p className="text-[11px] font-bold text-slate-500 font-noto mt-0.5 truncate">
                      {lang === 'bn' ? '০৯৬ কলার আইডি থেকে সরাসরি মোবাইল সিম কল' : 'Direct mobile GSM call via 096 sender'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setBroadcastMode('internet_voice')}
                  className={`p-4 rounded-[1.8rem] border-2 text-left transition-all flex items-center gap-3.5 cursor-pointer ${
                    broadcastMode === 'internet_voice'
                      ? 'bg-emerald-50/90 border-emerald-500 shadow-md shadow-emerald-500/10'
                      : 'bg-white border-slate-100 hover:border-slate-200'
                  }`}
                >
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    broadcastMode === 'internet_voice' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                  }`}>
                    <Wifi size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm font-black font-noto ${broadcastMode === 'internet_voice' ? 'text-emerald-900' : 'text-slate-700'}`}>
                        {lang === 'bn' ? 'ইন্টারনেট ভয়েস কল' : 'Internet Voice Call'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white font-noto">
                        {lang === 'bn' ? '০ টাকা / ফ্রি' : 'FREE'}
                      </span>
                    </div>
                    <p className="text-[11px] font-bold text-slate-500 font-noto mt-0.5 truncate">
                      {lang === 'bn' ? 'অভিভাবক পোর্টালে সরাসরি রিং ও অডিও প্লেব্যাক' : 'Direct app alert & audio playback'}
                    </p>
                  </div>
                </button>
              </div>
            )}

            {broadcastMode === 'gsm_voice' && IS_VOICE_BROADCAST_DISABLED && (
              <div className="bg-amber-50 dark:bg-amber-900/30 border-2 border-amber-200 dark:border-amber-700/50 rounded-2xl p-4 flex items-center gap-3 text-amber-800 dark:text-amber-200 shadow-xs">
                <AlertCircle className="shrink-0 text-amber-600 dark:text-amber-400" size={22} />
                <div className="text-xs sm:text-sm font-bold font-noto">
                  {lang === 'bn' 
                    ? (canUseInternetVoiceCall
                        ? 'ডিরেক্ট জিএসএম ভয়েস কল ব্রডকাস্ট বাটন টি বর্তমানে অফ রাখা হয়েছে। তবে আপনি "ইন্টারনেট ভয়েস কল (০ টাকা / ফ্রি)" ব্যবহার করতে পারবেন।'
                        : 'ভয়েস কল ব্রডকাস্ট বাটন টি অফ করে রাখা হয়েছে। পরবর্তীতে নির্দেশ দিলে আবার চালু করা হবে।')
                    : 'Direct GSM voice call broadcast is currently off.'}
                </div>
              </div>
            )}

            <div className="bg-white p-6 rounded-[2.5rem] shadow-bubble border border-slate-100">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
                <div className="space-y-7">
                  <div className="space-y-4">
                    <h4 className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-widest px-1">
                      {isSuperAdmin && broadcastMode === 'gsm_voice' ? 'লক্ষ্য নির্বাচন করুন (Target)' : t('step_1_class', lang)}
                    </h4>
                    
                    {!isPreSelected && !isInstPreSelected ? (
                      <div className="relative">
                        {(!isSuperAdmin || broadcastMode === 'internet_voice') ? (
                          <>
                            <div className="flex bg-slate-100 p-1 rounded-[1.5rem] mb-4 gap-1">
                              <button
                                type="button"
                                onClick={() => setTargetType('class')}
                                className={`flex-1 py-2 text-[11px] font-black uppercase tracking-wider rounded-[1.2rem] transition-all cursor-pointer font-noto ${targetType === 'class' || targetType === 'all' ? 'bg-white shadow-sm text-[#1E3A8A]' : 'text-slate-400'}`}
                              >
                                {lang === 'bn' ? 'ক্লাস নির্বাচন' : 'Select Class'}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setTargetType('teachers'); setSelectedClassId(''); }}
                                className={`flex-1 py-2 text-[11px] font-black uppercase tracking-wider rounded-[1.2rem] transition-all cursor-pointer font-noto ${targetType === 'teachers' ? 'bg-white shadow-sm text-[#1E3A8A]' : 'text-slate-400'}`}
                              >
                                {lang === 'bn' ? 'শিক্ষক নির্বাচন' : 'Select Teachers'}
                              </button>
                            </div>

                            {targetType === 'class' || targetType === 'all' ? (
                              <>
                                <button onClick={() => setShowClassDropdown(!showClassDropdown)} className="w-full h-[60px] px-6 rounded-[1.5rem] border-2 bg-slate-50 border-slate-100 flex items-center justify-between">
                                  <span className="text-base font-black font-noto text-[#1E3A8A]">{getSelectedClassName()}</span>
                                  <ChevronDown className={`text-slate-300 transition-all ${showClassDropdown ? 'rotate-180' : ''}`} size={20} />
                                </button>
                                
                                {selectedClassId && targetType === 'class' && (
                                  <div className="flex items-center gap-2 px-4 py-2 mt-2 bg-blue-50 rounded-xl border border-blue-100 animate-in fade-in slide-in-from-top-2">
                                    <Users size={16} className="text-[#2563EB]" />
                                    <p className="text-[11px] font-black text-[#2563EB] uppercase tracking-wider">
                                      {lang === 'bn' ? 'মোট শিক্ষার্থী' : 'Total Students'}: {classStudents.length} {lang === 'bn' ? 'জন' : ''}
                                    </p>
                                  </div>
                                )}
                                {showClassDropdown && (
                                  <div className="absolute top-[120px] left-0 right-0 mt-3 bg-white rounded-[2rem] shadow-bubble border border-slate-100 z-[100] p-2 max-h-60 overflow-y-auto">
                                    <button onClick={() => { setTargetType('all'); setShowClassDropdown(false); }} className={`w-full text-left px-5 py-3.5 rounded-xl mb-1 ${targetType === 'all' ? 'bg-[#2563EB] text-white' : 'hover:bg-slate-50 text-[#1E3A8A]'}`}>
                                      <span className="font-black font-noto">{lang === 'bn' ? 'সকল শিক্ষার্থী (সম্পূর্ণ প্রতিষ্ঠান)' : 'All Students (Entire Institution)'}</span>
                                    </button>
                                    {classes.map(cls => (
                                      <button key={cls.id} onClick={() => { setSelectedClassId(cls.id); setTargetType('class'); setShowClassDropdown(false); }} className={`w-full text-left px-5 py-3.5 rounded-xl mb-1 ${selectedClassId === cls.id ? 'bg-[#2563EB] text-white' : 'hover:bg-slate-50 text-[#1E3A8A]'}`}>
                                        <span className="font-black font-noto">{cls.class_name}</span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            ) : targetType === 'teachers' ? (
                              <div className="flex items-center gap-2 px-4 py-3 bg-indigo-50 rounded-xl border border-indigo-100 animate-in fade-in slide-in-from-top-2">
                                <Users size={16} className="text-indigo-600" />
                                <p className="text-[11px] font-black text-indigo-600 uppercase tracking-wider">
                                  {lang === 'bn' ? 'মোট শিক্ষক' : 'Total Teachers'}: {teachers.length}
                                </p>
                              </div>
                            ) : null}
                          </>
                        ) : (targetType === 'specific_institution' && isSuperAdmin) ? (
                              <>
                                <button onClick={() => setShowInstitutionDropdown(!showInstitutionDropdown)} className="w-full h-[60px] px-6 rounded-[1.5rem] border-2 bg-slate-50 border-slate-100 flex items-center justify-between group hover:border-blue-200 transition-all">
                                  <span className={`text-base font-black font-noto ${selectedInstitutionIds.length > 0 ? 'text-[#1E3A8A]' : 'text-slate-400'}`}>
                                    {selectedInstitutionIds.length > 0 ? `${selectedInstitutionIds.length} টি প্রতিষ্ঠান নির্বাচিত` : 'প্রতিষ্ঠান নির্বাচন করুন'}
                                  </span>
                                  <ChevronDown className={`text-slate-300 transition-all ${showInstitutionDropdown ? 'rotate-180' : ''}`} size={20} />
                                </button>
    
                                {selectedInstitutionIds.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 mt-2 animate-in fade-in slide-in-from-top-1">
                                    {allInstitutions.filter(i => selectedInstitutionIds.includes(i.id)).slice(0, 5).map(inst => (
                                      <div key={inst.id} className="bg-blue-50 text-[#2563EB] px-3 py-1 rounded-lg text-[10px] font-black border border-blue-100 flex items-center gap-1.5">
                                        {inst.name}
                                        <button onClick={(e) => { e.stopPropagation(); setSelectedInstitutionIds(prev => prev.filter(id => id !== inst.id)); }} className="hover:text-red-500 transition-colors">
                                          <X size={10} />
                                        </button>
                                      </div>
                                    ))}
                                    {selectedInstitutionIds.length > 5 && (
                                      <div className="bg-slate-50 text-slate-400 px-3 py-1 rounded-lg text-[10px] font-black border border-slate-100">
                                        + {selectedInstitutionIds.length - 5} More
                                      </div>
                                    )}
                                  </div>
                                )}
    
                                {showInstitutionDropdown && (
                                  <div className="absolute top-full left-0 right-0 mt-3 bg-white rounded-[2rem] shadow-bubble border border-slate-100 z-[100] p-2 max-h-72 overflow-y-auto animate-in fade-in slide-in-from-top-2">
                                    <div className="p-2 border-b border-slate-50 mb-2 flex items-center justify-between">
                                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-2">প্রতিষ্ঠানের তালিকা ({allInstitutions.length})</span>
                                      <button 
                                        onClick={() => {
                                          if (selectedInstitutionIds.length === allInstitutions.length) {
                                            setSelectedInstitutionIds([]);
                                          } else {
                                            setSelectedInstitutionIds(allInstitutions.map(i => i.id));
                                          }
                                        }}
                                        className="text-[10px] font-black text-blue-500 uppercase tracking-widest hover:underline px-2"
                                      >
                                        {selectedInstitutionIds.length === allInstitutions.length ? 'Deselect All' : 'Select All'}
                                      </button>
                                    </div>
                                    {allInstitutions.map(inst => (
                                      <button 
                                        key={inst.id} 
                                        onClick={() => { 
                                          const isSelected = selectedInstitutionIds.includes(inst.id);
                                          if (isSelected) {
                                            setSelectedInstitutionIds(prev => prev.filter(id => id !== inst.id));
                                          } else {
                                            setSelectedInstitutionIds(prev => [...prev, inst.id]);
                                          }
                                        }} 
                                        className={`w-full text-left px-5 py-3.5 rounded-xl mb-1 flex items-center justify-between group transition-all ${selectedInstitutionIds.includes(inst.id) ? 'bg-[#2563EB] text-white shadow-md scale-[1.02] z-10 relative' : 'hover:bg-slate-50 text-[#1E3A8A]'}`}
                                      >
                                        <div className="flex items-center gap-3">
                                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${selectedInstitutionIds.includes(inst.id) ? 'bg-white/20' : 'bg-slate-100'}`}>
                                            <Building2 size={16} />
                                          </div>
                                          <span className="font-black font-noto">{inst.name}</span>
                                        </div>
                                        {selectedInstitutionIds.includes(inst.id) && <Check size={16} strokeWidth={4} />}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            ) : (
                              <div className="bg-blue-50 p-6 rounded-[1.8rem] border border-blue-100 flex flex-col items-center text-center gap-3">
                                <div className="w-12 h-12 bg-white rounded-2xl flex items-center justify-center text-[#2563EB] shadow-sm">
                                  <Users size={24} />
                                </div>
                                <div>
                                  <p className="text-[11px] font-black text-[#2563EB] uppercase tracking-widest mb-1">Targeting All (Default)</p>
                                  <p className="text-sm font-black text-[#1E3A8A]">System-wide broadcast</p>
                                </div>
                              </div>
                            )}
                      </div>
                    ) : (
                      <div className="w-full h-[60px] px-6 rounded-[1.5rem] border-2 bg-blue-50 border-blue-100 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
                            {isInstPreSelected ? <Building2 size={16} /> : <Users size={16} />}
                          </div>
                          <span className="text-base font-black font-noto text-[#1E3A8A]">
                            {isInstPreSelected 
                              ? `${preSelectedInstitutionIds.length} ${lang === 'bn' ? 'টি প্রতিষ্ঠান নির্বাচিত' : 'Institutions Selected'}`
                              : `${preSelectedStudentIds.length} ${lang === 'bn' ? 'জন শিক্ষার্থী নির্বাচিত' : 'Students Selected'}`
                            }
                          </span>
                        </div>
                        <button onClick={() => onBack()} className="text-[10px] font-black text-[#2563EB] uppercase tracking-widest hover:underline">
                          {lang === 'bn' ? 'পরিবর্তন' : 'Change'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between px-1">
                      <h4 className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-widest">{t('select_voice', lang)}</h4>
                      {pendingVoicesCount > 0 && !canApproveVoice && (
                        <span className="text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                          <Clock size={10} /> {pendingVoicesCount} টি অপেক্ষমাণ
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      {(() => {
                        const chosenVoice = selectedVoiceId ? selectableVoices.find(v => v.id === selectedVoiceId) : null;
                        const chosenIsSystem = Boolean(chosenVoice?.is_global || chosenVoice?.institution_id === null || String(chosenVoice?.provider_voice_name || '').startsWith('[GLOBAL] '));
                        return (
                          <button
                            type="button"
                            onClick={() => setShowVoiceDropdown(true)}
                            className="w-full min-h-[60px] px-5 py-2.5 rounded-[1.5rem] border-2 bg-slate-50 border-slate-100 hover:border-blue-200 flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-xl bg-[#EAF4FF] text-[#2563EB] flex items-center justify-center shrink-0">
                                <Volume2 size={17} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className={`text-sm sm:text-base font-black font-noto truncate ${chosenVoice ? 'text-[#1E3A8A]' : 'text-slate-400'}`}>
                                  {chosenVoice ? chosenVoice.title : t('select_voice', lang)}
                                </p>
                                {chosenVoice && (
                                  <p className="text-[11px] font-bold text-slate-500 font-noto truncate">
                                    {chosenIsSystem
                                      ? (lang === 'bn' ? 'সিস্টেম ভয়েস' : 'System Voice')
                                      : (lang === 'bn' ? 'নিজের ভয়েস' : 'My Voice')}
                                    {' · '}
                                    {chosenVoice.provider_status === 'internet_only'
                                      ? (lang === 'bn' ? 'ইন্টারনেট (ফ্রি)' : 'Internet (Free)')
                                      : canUseInternetVoiceCall
                                        ? (lang === 'bn' ? 'জিএসএম ও ইন্টারনেট' : 'GSM & Internet')
                                        : (lang === 'bn' ? 'জিএসএম' : 'GSM')}
                                  </p>
                                )}
                              </div>
                            </div>
                            <ChevronDown className={`text-slate-400 shrink-0 transition-transform ${showVoiceDropdown ? 'rotate-180' : ''}`} size={20} />
                          </button>
                        );
                      })()}

                      <VoiceTemplatePickerModal
                        isOpen={showVoiceDropdown}
                        onClose={() => setShowVoiceDropdown(false)}
                        voices={dropdownVoices}
                        selectedVoiceId={selectedVoiceId}
                        onSelect={(v) => {
                          setSelectedVoiceId(v.id);
                          setShowVoiceDropdown(false);
                        }}
                        lang={lang}
                        voiceDurations={voiceDurations}
                        onlyApproved={false}
                        onCreateNew={() => {
                          setShowVoiceDropdown(false);
                          setActiveTab('templates');
                          setShowUploadModal(true);
                        }}
                      />
                    </div>
                    {pendingVoicesCount > 0 && !canApproveVoice && (
                      <p className="text-[10px] font-bold text-amber-700 bg-amber-50 p-2 rounded-xl border border-amber-100 flex items-center gap-1.5 font-noto">
                        <Info size={12} className="shrink-0 text-amber-600" />
                        <span>{lang === 'bn' ? `${pendingVoicesCount} টি ভয়েস বার্তা সুপার অ্যাডমিনের অনুমোদনের অপেক্ষায় রয়েছে। অনুমোদন না হওয়া পর্যন্ত সেগুলো দিয়ে কল পাঠানো যাবে না।` : `${pendingVoicesCount} voice(s) pending Super Admin approval.`}</span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-6 flex flex-col justify-between">
                  {broadcastMode === 'internet_voice' ? (
                    <div className="space-y-4">
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-[1.5rem] p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-emerald-900 font-noto flex items-center gap-1.5">
                            <Wifi size={15} className="text-emerald-600" />
                            <span>{lang === 'bn' ? 'জিরো-কস্ট ইন্টারনেট ভয়েস কল' : 'Zero-Cost Internet Voice Call'}</span>
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black font-noto">
                            খরচ: ০ টাকা
                          </span>
                        </div>
                        <p className="text-[11px] font-bold text-emerald-700 font-noto leading-relaxed">
                          অভিভাবকের প্যারেন্ট পোর্টাল অ্যাপে সরাসরি রিং বেজে ভয়েস কল হিসেবে অডিও শোনানো হবে এবং ইনবক্সেও সংরক্ষিত থাকবে। ওয়ালেট ব্যালেন্স থেকে কোনো টাকা কাটা হবে না।
                        </p>
                      </div>

                      <div>
                        <label className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-widest px-1 mb-1.5 block font-noto">
                          {lang === 'bn' ? 'কলের শিরোনাম (ঐচ্ছিক)' : 'Call Title (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={internetCallTitle}
                          onChange={(e) => setInternetCallTitle(e.target.value)}
                          placeholder={lang === 'bn' ? 'যেমন: জরুরি বিজ্ঞপ্তি / ছুটির নোটিশ' : 'e.g. Urgent Notice'}
                          className="w-full h-12 px-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500 font-noto"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-widest px-1 mb-1.5 block font-noto">
                          {lang === 'bn' ? 'সংক্ষিপ্ত বার্তা / ট্রান্সক্রিপ্ট (ঐচ্ছিক)' : 'Transcript / Message (Optional)'}
                        </label>
                        <textarea
                          rows={2}
                          value={internetCallBody}
                          onChange={(e) => setInternetCallBody(e.target.value)}
                          placeholder={lang === 'bn' ? 'কল রিসিভ করলে বা নোটিফিকেশনে অভিভাবক এই লেখা দেখতে পাবেন...' : 'Short summary text displayed during call...'}
                          className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500 font-noto resize-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <h4 className="text-[11px] font-black text-[#1E3A8A] uppercase tracking-widest px-1">{t('select_sender_id', lang)}</h4>
                      <div className="relative">
                        <button onClick={() => setShowSenderDropdown(!showSenderDropdown)} className="w-full h-[60px] px-6 rounded-[1.5rem] border-2 bg-slate-50 border-slate-100 flex items-center justify-between">
                          <span className="text-base font-black font-noto text-[#1E3A8A]">
                            {selectedSenderId ? (senders.find(s => (s.id || s.callingNumber || s.caller_id) === selectedSenderId)?.callingNumber || selectedSenderId) : t('select_sender_id', lang)}
                          </span>
                          <ChevronDown className={`text-slate-300 transition-all ${showSenderDropdown ? 'rotate-180' : ''}`} size={20} />
                        </button>
                        {showSenderDropdown && (
                          <div className="absolute top-full left-0 right-0 mt-3 bg-white rounded-[2rem] shadow-bubble border border-slate-100 z-[100] p-2 max-h-60 overflow-y-auto">
                            {senders.map(s => (
                              <button key={s.id || s.callingNumber || s.caller_id} onClick={() => { setSelectedSenderId(s.id || s.callingNumber || s.caller_id); setShowSenderDropdown(false); }} className={`w-full text-left px-5 py-3.5 rounded-xl mb-1 ${(s.id || s.callingNumber || s.caller_id) === selectedSenderId ? 'bg-[#2563EB] text-white' : 'hover:bg-slate-50 text-[#1E3A8A]'}`}>
                                <span className="font-black font-noto">{s.callingNumber || s.caller_id || s.id || s.name}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {broadcastMode === 'internet_voice' ? (
                    <button
                      type="button"
                      onClick={handleBroadcast}
                      disabled={
                        !selectedVoiceId ||
                        (targetType === 'class' && !selectedClassId && !isPreSelected) ||
                        (targetType === 'teachers' && teachers.length === 0) ||
                        isBroadcasting
                      }
                      className="w-full h-[64px] font-black rounded-full shadow-premium flex items-center justify-center gap-3 text-base sm:text-lg transition-all mt-auto bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 disabled:opacity-40 cursor-pointer font-noto"
                    >
                      {isBroadcasting ? <Loader2 className="animate-spin" size={24} /> : (
                        <>
                          <PhoneCall size={20} />
                          <span>{lang === 'bn' ? 'ফ্রি ইন্টারনেট ভয়েস কল পাঠান (০ টাকা)' : 'Send Free Internet Voice Call'}</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button 
                      onClick={handleBroadcast}
                      disabled={IS_VOICE_BROADCAST_DISABLED || !selectedVoiceId || (targetType === 'class' && !selectedClassId && !isPreSelected && !isTargetingInstitutions) || (targetType === 'teachers' && teachers.length === 0) || (targetType === 'specific_institution' && selectedInstitutionIds.length === 0) || !selectedSenderId || isBroadcasting}
                      className={`w-full h-[64px] font-black rounded-full shadow-premium flex items-center justify-center gap-3 text-lg transition-all mt-auto ${
                        IS_VOICE_BROADCAST_DISABLED
                          ? 'bg-slate-400 text-white cursor-not-allowed opacity-70'
                          : 'bg-[#2563EB] text-white active:scale-95 disabled:opacity-40'
                      }`}
                    >
                      {isBroadcasting ? <Loader2 className="animate-spin" size={24} /> : (
                        <>
                          <Send size={20} /> 
                          {IS_VOICE_BROADCAST_DISABLED
                            ? (lang === 'bn' ? 'ব্রডকাস্ট অফ আছে (OFF)' : 'Voice Broadcast Disabled')
                            : (targetType === 'all_institutions' ? 'Broadcasting to All Institutions' : 
                               targetType === 'specific_institution' ? `Calling ${selectedInstitutionIds.length} Institutions` :
                               t('start_broadcast', lang))}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'templates' && (
          <div className="space-y-5 animate-in slide-in-from-bottom-5">
            <div className="flex flex-wrap items-center justify-between gap-3 px-2">
              <div>
                <h2 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{t('your_voices', lang)}</h2>
                <p className="text-xs font-bold text-slate-500 mt-0.5 font-noto">
                  {lang === 'bn' ? 'ব্রডকাস্টে ব্যবহারের জন্য অনুমোদিত ও পেন্ডিং ভয়েস বার্তা তালিকা' : 'List of approved and pending voice templates'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a 
                  href="https://deevox.deenora.app/" 
                  target="_blank" 
                  rel="noopener noreferrer" 
                  className="bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 hover:from-purple-700 hover:via-indigo-700 hover:to-blue-700 text-white px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 active:scale-95 transition-all shadow-md shadow-purple-500/20 cursor-pointer font-noto shrink-0"
                  title="Deevox এআই ভয়েস জেনারেটরে যান"
                >
                  <Sparkles size={15} className="text-amber-300 animate-pulse shrink-0" />
                  <span>{lang === 'bn' ? 'ভয়েস তৈরি করুন (Deevox)' : 'Generate Voice (Deevox)'}</span>
                  <ExternalLink size={13} className="opacity-80 shrink-0" />
                </a>
                <button 
                  onClick={() => setShowUploadModal(true)} 
                  className="bg-[#2563EB] hover:bg-blue-700 text-white px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 active:scale-95 transition-all shadow-md shadow-blue-200 cursor-pointer font-noto shrink-0"
                >
                  <Plus size={16} /> <span>{canApproveVoice ? (lang === 'bn' ? 'নতুন ভয়েস আপলোড / রেকর্ড' : 'Upload / Record Voice') : (lang === 'bn' ? 'নতুন ভয়েস আপলোড' : 'Upload Voice')}</span>
                </button>
                <button 
                  onClick={() => fetchVoices(true)} 
                  disabled={loading} 
                  className="bg-blue-50 text-[#2563EB] px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 active:scale-95 transition-all border border-blue-100 hover:bg-blue-100 cursor-pointer font-noto shrink-0"
                >
                  {loading ? <Loader2 className="animate-spin" size={14} /> : <History size={14} />} {t('sync_voices', lang)}
                </button>
              </div>
            </div>

            {/* Super Admin / Manager Pending Voices Alert Banner */}
            {canApproveVoice && pendingVoicesCount > 0 && (
              <div className="bg-amber-500/10 border-2 border-amber-500/30 p-4 sm:p-5 rounded-3xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in fade-in duration-300 shadow-sm">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-md">
                    <Mic size={22} className="animate-pulse" />
                  </div>
                  <div>
                    <h4 className="font-black text-amber-900 dark:text-amber-300 text-sm font-noto flex items-center gap-2">
                      <span>{pendingVoicesCount} টি নতুন ভয়েস বার্তা অনুমোদনের অপেক্ষায় জমা হয়েছে!</span>
                    </h4>
                    <p className="text-xs font-bold text-amber-700 dark:text-amber-400 font-noto mt-0.5">
                      ইউজারদের পাঠানো অডিওগুলো প্লে করে শুনুন এবং অনুমোদন বা নির্দিষ্ট প্রতিষ্ঠানে এসাইন করুন।
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setVoiceStatusFilter('pending')}
                  className="w-full sm:w-auto px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl shadow-md transition-all shrink-0 active:scale-95 cursor-pointer flex items-center justify-center gap-2 font-noto"
                >
                  <Clock size={15} />
                  <span>পেন্ডিং ভয়েস পর্যালোচনা করুন ({pendingVoicesCount})</span>
                </button>
              </div>
            )}

            {/* Voice Status Filter Tabs */}
            <div className="flex items-center gap-2 px-1 overflow-x-auto py-1">
              {(canApproveVoice ? (['pending', 'approved', 'awaj'] as const) : (['pending', 'approved'] as const)).map(statusKey => {
                const count = voices.filter(v => {
                  const status = v.admin_status || v.provider_status || 'approved';
                  if (statusKey === 'pending') return status === 'pending';
                  if (statusKey === 'approved') return status === 'approved';
                  return Boolean(v.provider_voice_id || v.provider_voice_name || !v.institution_id);
                }).length;

                return (
                  <button
                    key={statusKey}
                    onClick={() => setVoiceStatusFilter(statusKey)}
                    className={`px-5 py-2.5 rounded-2xl text-xs font-black transition-all cursor-pointer flex items-center gap-2 font-noto ${
                      voiceStatusFilter === statusKey 
                        ? 'bg-[#1E3A8A] text-white shadow-md' 
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <span>
                      {statusKey === 'pending' 
                        ? (canApproveVoice ? (lang === 'bn' ? 'ইউজার পেন্ডিং ভয়েস' : 'User Pending') : (lang === 'bn' ? 'পেন্ডিং (অপেক্ষমাণ)' : 'Pending'))
                        : statusKey === 'approved' 
                        ? (lang === 'bn' ? 'অনুমোদিত ভয়েস' : 'Approved') 
                        : (lang === 'bn' ? 'আওয়াজ রেজিস্টার্ড ভয়েস' : 'Awaj Register')}
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${voiceStatusFilter === statusKey ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {loading ? (
              <div className="flex justify-center py-10"><Loader2 className="animate-spin text-[#2563EB]" size={30} /></div>
            ) : filteredVoices.length > 0 ? (() => {
              const globalFilteredVoices = filteredVoices.filter(v => Boolean(v.is_global || v.institution_id === null));
              const customFilteredVoices = filteredVoices.filter(v => !v.is_global && v.institution_id !== null);
              const canModifyGlobal = isSuperAdmin || isManager;

              const renderVoiceCard = (v: any) => {
                const status = v.admin_status || v.provider_status || 'approved';
                const isPending = status === 'pending';
                const isRejected = status === 'rejected';
                const isGlobalTpl = Boolean(v.is_global || v.institution_id === null);
                const audioTargetUrl = v.file_url || v.preview_url || v.url;
                const canMutateThisVoice = !isGlobalTpl || canModifyGlobal;
                const isInternetTpl = v.provider_status === 'internet_only';

                return (
                  <div key={v.id} className={`p-4 sm:p-5 rounded-[2.2rem] border shadow-bubble space-y-3 min-w-0 ${isGlobalTpl ? 'bg-gradient-to-br from-white to-indigo-50/40 border-indigo-100' : 'bg-white border-slate-100'}`}>
                     <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                           <div className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 mt-0.5 ${
                             isPending ? 'bg-amber-50 text-amber-600 border-amber-100' :
                             isRejected ? 'bg-red-50 text-red-600 border-red-100' :
                             isGlobalTpl ? 'bg-indigo-50 text-indigo-600 border-indigo-100' :
                             'bg-emerald-50 text-emerald-600 border-emerald-100'
                           }`}>
                              {isGlobalTpl ? <Volume2 size={18} /> : <Mic size={18} />}
                           </div>
                           <div className="min-w-0 flex-1">
                             <div className="flex items-center gap-1.5 flex-wrap">
                               <h4 className="font-black text-[#1E3A8A] text-sm sm:text-[15px] font-noto break-words">{v.title}</h4>
                               {canMutateThisVoice && (
                                 <button
                                   onClick={() => setEditingVoice({ id: v.id, title: v.title })}
                                   className="p-1 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                                   title={lang === 'bn' ? 'ভয়েস নাম এডিট করুন' : 'Edit Title'}
                                 >
                                   <Edit2 size={13} />
                                 </button>
                               )}
                             </div>
                             <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                               {isGlobalTpl && (
                                 <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 flex items-center gap-1 w-fit font-noto">
                                   <Sparkles size={10} /> সিস্টেম টেমপ্লেট
                                 </span>
                               )}
                               {isPending ? (
                                 <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1 w-fit font-noto">
                                   <Clock size={10} /> {lang === 'bn' ? 'অপেক্ষমাণ (পেন্ডিং)' : 'Pending'}
                                 </span>
                               ) : isRejected ? (
                                 <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 flex items-center gap-1 w-fit font-noto">
                                   <XCircle size={10} /> {lang === 'bn' ? 'বাতিলকৃত' : 'Rejected'}
                                 </span>
                               ) : (
                                 <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-fit font-noto">
                                   <CheckCircle2 size={10} /> {lang === 'bn' ? 'অনুমোদিত' : 'Approved'}
                                 </span>
                               )}
                               <span className={`text-[9px] font-black px-2 py-0.5 rounded-full border font-noto ${
                                 isInternetTpl ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-blue-50 text-blue-700 border-blue-200'
                               }`}>
                                 {isInternetTpl
                                   ? (lang === 'bn' ? 'ইন্টারনেট (ফ্রি)' : 'Internet (Free)')
                                   : canUseInternetVoiceCall
                                     ? (lang === 'bn' ? 'জিএসএম ও ইন্টারনেট' : 'GSM & Internet')
                                     : (lang === 'bn' ? 'জিএসএম' : 'GSM')}
                               </span>
                               <span className="text-[9px] font-black text-[#2563EB] bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-full flex items-center gap-1 w-fit font-noto">
                                 <Clock size={10} className="text-blue-500" />
                                 {voiceDurations[v.id] || v.duration ? `${voiceDurations[v.id] || v.duration} সেকেন্ড` : 'ডিউরেশন...' }
                               </span>
                               {canApproveVoice && (
                                 <span className="text-[9px] font-black text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full flex items-center gap-1 w-fit font-noto">
                                   <Building2 size={10} className="text-blue-500" />
                                   {allInstitutions.find(i => i.id === v.institution_id)?.name || 'সিস্টেম / গ্লোবাল'}
                                 </span>
                               )}
                             </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {audioTargetUrl && (
                            <button 
                              onClick={() => togglePlay(v.id, audioTargetUrl)}
                              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all cursor-pointer ${playingId === v.id ? 'bg-amber-100 text-amber-600' : 'bg-blue-50 text-[#2563EB] hover:bg-blue-100'}`}
                              title={lang === 'bn' ? 'প্লে করে শুনুন' : 'Play Audio'}
                            >
                              {playingId === v.id ? <Pause size={18} /> : <Play size={18} fill="currentColor" />}
                            </button>
                          )}
                          {canMutateThisVoice && (
                            <button 
                              onClick={() => setShowDeleteConfirm({ id: v.id, providerId: v.provider_voice_id, fileUrl: v.file_url, title: v.title })}
                              className="w-9 h-9 sm:w-10 sm:h-10 bg-red-50 text-red-500 rounded-full flex items-center justify-center hover:bg-red-100 transition-colors cursor-pointer"
                              title="মুছে ফেলুন"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                     </div>

                     {!isPending && !isRejected && (
                       <div className="pt-1 flex items-center gap-2">
                         <button
                           type="button"
                           onClick={() => {
                             setSelectedVoiceId(v.id);
                             if (isInternetTpl && canUseInternetVoiceCall) {
                               setBroadcastMode('internet_voice');
                             } else if (!isInternetTpl) {
                               setBroadcastMode('gsm_voice');
                             }
                             setActiveTab('broadcast');
                           }}
                           className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black font-noto flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer shadow-xs"
                         >
                           <Send size={13} />
                           <span>{lang === 'bn' ? 'ব্রডকাস্টে সিলেক্ট করুন' : 'Select for Broadcast'}</span>
                         </button>
                       </div>
                     )}

                     {/* Admin / Manager Approval Action Buttons if Pending */}
                     {isPending && canApproveVoice && (
                       <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                         <button
                           onClick={() => handleApproveVoice(v.id)}
                           className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-sm active:scale-95 cursor-pointer"
                         >
                           <CheckCircle2 size={14} />
                           <span>{lang === 'bn' ? 'অনুমোদন করুন' : 'Approve'}</span>
                         </button>
                         <button
                           onClick={() => handleRejectVoice(v.id)}
                           className="py-2 px-3 bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs rounded-xl flex items-center justify-center gap-1 transition-all border border-red-200 cursor-pointer"
                         >
                           <XCircle size={14} />
                           <span>{lang === 'bn' ? 'বাতিল' : 'Reject'}</span>
                         </button>
                       </div>
                     )}

                     {/* Admin / Manager Re-approve Action if Rejected */}
                     {isRejected && canApproveVoice && (
                       <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                         <button
                           onClick={() => handleApproveVoice(v.id)}
                           className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all shadow-sm active:scale-95 cursor-pointer"
                         >
                           <CheckCircle2 size={14} />
                           <span>{lang === 'bn' ? 'পুনরায় অনুমোদন দিন' : 'Re-Approve'}</span>
                         </button>
                       </div>
                     )}
                     {/* Info note for regular user when pending */}
                     {isPending && !canApproveVoice && (
                       <p className="text-[10px] font-bold text-amber-700 bg-amber-50 p-2.5 rounded-xl border border-amber-100 flex items-center gap-1.5 font-noto">
                         <Info size={13} className="shrink-0 text-amber-600" />
                         <span>{lang === 'bn' ? 'এটি এখন পেন্ডিং অবস্থায় আছে। এডমিন / ম্যানেজার অনুমোদন দিলেই ব্রডকাস্টে ব্যবহার করা যাবে।' : 'Pending approval from Admin / Manager.'}</span>
                       </p>
                     )}

                     {!isGlobalTpl && childBranches.length > 0 && !isPending && !isRejected && (
                       <div className="pt-2 border-t border-slate-100 flex justify-end">
                         <button 
                           onClick={() => {
                             setAssignModalVoice(v);
                             setSelectedBranchIds([]);
                             setAssignVoiceSuccess('');
                             setAssignVoiceError('');
                           }}
                           title="শাখা একাউন্টে এসাইন করুন"
                           className="w-full py-2 px-3 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer border border-purple-100/60 shadow-sm active:scale-95"
                         >
                           <Building2 size={14} />
                           <span>{lang === 'bn' ? 'শাখায় এসাইন করুন' : 'Assign to Branch'}</span>
                         </button>
                       </div>
                     )}
                  </div>
                );
              };

              if (voiceStatusFilter === 'approved') {
                const activeSource =
                  voiceSourceTab === 'system' && globalFilteredVoices.length === 0 && customFilteredVoices.length > 0
                    ? 'custom'
                    : voiceSourceTab;
                const activeList = activeSource === 'system' ? globalFilteredVoices : customFilteredVoices;

                return (
                  <div className="space-y-4">
                    <div
                      role="tablist"
                      aria-label={lang === 'bn' ? 'ভয়েস টেমপ্লেটের ধরন' : 'Voice Template Source'}
                      className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-slate-100/90 border border-slate-200/80 max-w-md"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeSource === 'system'}
                        onClick={() => setVoiceSourceTab('system')}
                        className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer ${
                          activeSource === 'system'
                            ? 'bg-white text-[#1E3A8A] shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Volume2 size={14} className={activeSource === 'system' ? 'text-[#2563EB]' : 'text-slate-400'} />
                        <span>{lang === 'bn' ? 'সিস্টেম ভয়েস' : 'System Voice'}</span>
                        <span className="tabular-nums text-[11px] font-bold opacity-75">({globalFilteredVoices.length})</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={activeSource === 'custom'}
                        onClick={() => setVoiceSourceTab('custom')}
                        className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer ${
                          activeSource === 'custom'
                            ? 'bg-white text-[#1E3A8A] shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Mic size={14} className={activeSource === 'custom' ? 'text-[#2563EB]' : 'text-slate-400'} />
                        <span>{lang === 'bn' ? 'নিজের ভয়েস' : 'My Voice'}</span>
                        <span className="tabular-nums text-[11px] font-bold opacity-75">({customFilteredVoices.length})</span>
                      </button>
                    </div>

                    {activeList.length > 0 ? (
                      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                        {activeList.map(renderVoiceCard)}
                      </div>
                    ) : (
                      <div className="text-center py-12 px-4 bg-slate-50 rounded-[2rem] border-2 border-dashed border-slate-200 space-y-2.5">
                        <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center mx-auto">
                          {activeSource === 'system' ? <Volume2 size={20} /> : <Mic size={20} />}
                        </div>
                        <p className="text-xs font-black text-slate-600 font-noto">
                          {activeSource === 'system'
                            ? (lang === 'bn' ? 'কোনো সিস্টেম ভয়েস পাওয়া যায়নি' : 'No system voices available')
                            : (lang === 'bn' ? 'আপনার প্রতিষ্ঠানের কোনো অনুমোদিত ভয়েস নেই' : 'No approved custom voices yet')}
                        </p>
                        {activeSource === 'custom' && (
                          <button
                            type="button"
                            onClick={() => setShowUploadModal(true)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-black font-noto transition-colors cursor-pointer"
                          >
                            <Plus size={14} />
                            <span>{lang === 'bn' ? 'নতুন ভয়েস রেকর্ড / আপলোড' : 'Record / Upload Voice'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div className="space-y-6">
                  {globalFilteredVoices.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between px-1">
                        <h4 className="text-xs font-black text-indigo-700 uppercase tracking-wider font-noto flex items-center gap-1.5">
                          <Sparkles size={14} className="text-indigo-600" />
                          <span>{lang === 'bn' ? 'সিস্টেম ভয়েস (সবার জন্য)' : 'System Voices (Global)'}</span>
                        </h4>
                        <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                          {globalFilteredVoices.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                        {globalFilteredVoices.map(renderVoiceCard)}
                      </div>
                    </div>
                  )}

                  {customFilteredVoices.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between px-1">
                        <h4 className="text-xs font-black text-[#1E3A8A] uppercase tracking-wider font-noto flex items-center gap-1.5">
                          <Mic size={14} className="text-[#2563EB]" />
                          <span>{lang === 'bn' ? 'নিজের ভয়েস (প্রতিষ্ঠানের)' : 'My Voices (Institution)'}</span>
                        </h4>
                        <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                          {customFilteredVoices.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                        {customFilteredVoices.map(renderVoiceCard)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })() : (
              <div className="text-center py-16 bg-slate-50 rounded-[3rem] border-2 border-dashed border-slate-200">
                 <Mic className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                 <p className="text-slate-400 font-black text-xs uppercase tracking-widest">{t('no_templates', lang)}</p>
                 <p className="text-slate-400 text-xs mt-1 font-noto">
                   {lang === 'bn' ? 'নতুন ভয়েস বার্তা আপলোড বা রেকর্ড করতে উপরের বোতামে চাপ দিন' : 'Click the button above to upload or record a new voice message'}
                 </p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <div className="space-y-4 animate-in slide-in-from-bottom-5">
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <h2 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-2 flex items-center gap-2">
                <History size={12} /> {t('history', lang)}
              </h2>
            </div>

            {canUseInternetVoiceCall && (
              <div className="grid grid-cols-2 gap-2.5 bg-slate-100/90 p-1.5 rounded-[1.8rem] border border-slate-200/80 max-w-xl">
                <button
                  type="button"
                  onClick={() => setHistorySubTab('direct_voice')}
                  className={`py-3 px-4 rounded-[1.4rem] text-xs sm:text-sm font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    historySubTab === 'direct_voice'
                      ? 'bg-[#2563EB] text-white shadow-md shadow-blue-600/20'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <PhoneCall size={15} className="shrink-0" />
                  <span>{lang === 'bn' ? 'ডিরেক্ট ভয়েস কল' : 'Direct Voice Call'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistorySubTab('internet_voice')}
                  className={`py-3 px-4 rounded-[1.4rem] text-xs sm:text-sm font-black font-noto flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    historySubTab === 'internet_voice'
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <Wifi size={15} className="shrink-0" />
                  <span>{lang === 'bn' ? 'ইন্টারনেট ভয়েস কল' : 'Internet Voice Call'}</span>
                </button>
              </div>
            )}

            {historySubTab === 'internet_voice' && canUseInternetVoiceCall && (
              <div className="bg-white/95 backdrop-blur-md rounded-[2.2rem] p-5 sm:p-7 border border-emerald-200/80 shadow-bubble space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <Wifi size={20} />
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-black text-slate-900 font-noto">
                        {lang === 'bn' ? 'ইন্টারনেট ভয়েস কল ইতিহাস' : 'Internet Voice Call History'}
                      </h3>
                      <p className="text-[11px] font-bold text-slate-500 font-noto">
                        {lang === 'bn' ? 'কে কে কল রিসিভ/শোনা হয়েছে এবং পাঠানো অবস্থা দেখুন' : 'Track guardian receipt status, audio playback, and records'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={fetchInternetVoiceHistory}
                    disabled={isFetchingInternetHistory}
                    className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-black font-noto flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                  >
                    <RefreshCw size={14} className={isFetchingInternetHistory ? 'animate-spin' : ''} />
                    <span>{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
                  </button>
                </div>

                {isFetchingInternetHistory && internetVoiceHistory.length === 0 ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-xs font-bold font-noto">
                    <Loader2 size={20} className="animate-spin text-emerald-600" />
                    <span>{lang === 'bn' ? 'কল ইতিহাস লোড হচ্ছে...' : 'Loading call history...'}</span>
                  </div>
                ) : internetVoiceHistory.length === 0 ? (
                  <div className="py-16 text-center rounded-[2rem] border-2 border-dashed border-slate-200 bg-slate-50/70">
                    <Wifi className="w-9 h-9 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-bold text-slate-500 font-noto">
                      {lang === 'bn' ? 'এখনো কোনো ইন্টারনেট ভয়েস কল পাঠানো হয়নি।' : 'No internet voice calls sent yet.'}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {internetVoiceHistory.map((item) => {
                      const isExpanded = expandedInternetCallId === item.call_id;
                      const normalizedAudioUrl = normalizeVoiceAudioUrl(item.audio_url);
                      const resolveRecipientLabel = (rec: { guardian_phone: string; student_id: string | null }) => {
                        const cleanLast10 = String(rec.guardian_phone || '').replace(/\D/g, '').slice(-10);
                        const stMatch =
                          (rec.student_id ? allStudentsForBroadcast.find((s) => s.id === rec.student_id) : undefined) ||
                          (cleanLast10
                            ? allStudentsForBroadcast.find(
                                (s) =>
                                  String(s.guardian_phone || '').replace(/\D/g, '').slice(-10) === cleanLast10 ||
                                  String(s.guardian_phone_2 || '').replace(/\D/g, '').slice(-10) === cleanLast10
                              )
                            : undefined);
                        if (stMatch?.student_name) {
                          return stMatch.roll ? `${stMatch.student_name} (${lang === 'bn' ? 'রোল' : 'Roll'}: ${stMatch.roll})` : stMatch.student_name;
                        }
                        return rec.guardian_phone || (lang === 'bn' ? 'অভিভাবক' : 'Guardian');
                      };
                      const previewRecipients = (item.recipients || []).slice(0, 2).map(resolveRecipientLabel);
                      const remainingRecipientsCount = Math.max(0, (item.recipients?.length || 0) - previewRecipients.length);
                      const isAllReceived = item.total_sent > 0 && item.received_count >= item.total_sent;
                      const hasAnyReceived = item.received_count > 0;

                      return (
                        <div key={item.call_id} className="rounded-[1.8rem] border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-3.5 shadow-sm">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="text-sm sm:text-[15px] font-black text-slate-900 font-noto break-words">{item.title}</h4>
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black font-noto">
                                  ০ টাকা
                                </span>
                                {isAllReceived ? (
                                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black font-noto flex items-center gap-1">
                                    <CheckCircle2 size={11} />
                                    <span>{lang === 'bn' ? 'রিসিভড / শোনা হয়েছে' : 'Received / Listened'}</span>
                                  </span>
                                ) : hasAnyReceived ? (
                                  <span className="px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 border border-teal-200 text-[10px] font-black font-noto">
                                    {lang === 'bn' ? `রিসিভড (${item.received_count}/${item.total_sent})` : `Received (${item.received_count}/${item.total_sent})`}
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-black font-noto">
                                    {lang === 'bn' ? 'পাঠানো হয়েছে' : 'Sent'}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-bold text-slate-500 font-noto flex items-center gap-1.5">
                                <Clock size={12} className="text-slate-400 shrink-0" />
                                <span>{item.created_at ? new Date(item.created_at).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US') : ''}</span>
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setInternetHistoryDeleteConfirm({
                                  call_id: item.call_id,
                                  institution_id: item.institution_id,
                                  title: item.title,
                                  notification_ids: item.notification_ids,
                                })
                              }
                              className="w-9 h-9 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200/80 flex items-center justify-center shrink-0 transition-all active:scale-95 cursor-pointer"
                              title={lang === 'bn' ? 'রেকর্ড মুছে ফেলুন' : 'Delete Record'}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>

                          <div className="rounded-xl bg-white border border-slate-200/90 px-3 py-2.5 space-y-1">
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 font-noto">
                              {lang === 'bn' ? 'শিক্ষার্থী / প্রাপক' : 'Student / Recipient'}
                            </p>
                            <p className="text-xs font-bold text-slate-800 font-noto break-words">
                              {previewRecipients.length > 0
                                ? `${previewRecipients.join(', ')}${remainingRecipientsCount > 0 ? (lang === 'bn' ? ` এবং আরও ${remainingRecipientsCount} জন` : ` +${remainingRecipientsCount} more`) : ''}`
                                : (lang === 'bn' ? 'প্রাপক তথ্য নেই' : 'No recipient info')}
                            </p>
                          </div>

                          {normalizedAudioUrl && (
                            <div className="rounded-xl bg-white border border-slate-200/90 p-2.5 space-y-1.5">
                              <p className="text-[10px] font-black text-slate-500 font-noto flex items-center gap-1.5 px-1">
                                <Volume2 size={12} className="text-emerald-600" />
                                <span>{lang === 'bn' ? 'ভয়েস অডিও প্লেয়ার' : 'Voice Audio Player'}</span>
                              </p>
                              <audio controls preload="none" src={normalizedAudioUrl} className="w-full h-9" />
                            </div>
                          )}

                          <div className="grid grid-cols-3 gap-2">
                            <div className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-center">
                              <p className="text-[10px] font-bold text-slate-500 font-noto">{lang === 'bn' ? 'মোট পাঠানো' : 'Total Sent'}</p>
                              <p className="text-sm font-black text-slate-900">{item.total_sent}</p>
                            </div>
                            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-center">
                              <p className="text-[10px] font-bold text-emerald-700 font-noto">{lang === 'bn' ? 'রিসিভ করেছে' : 'Received'}</p>
                              <p className="text-sm font-black text-emerald-800">{item.received_count}</p>
                            </div>
                            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-center">
                              <p className="text-[10px] font-bold text-amber-700 font-noto">{lang === 'bn' ? 'অপেক্ষমান' : 'Pending'}</p>
                              <p className="text-sm font-black text-amber-800">{item.pending_count}</p>
                            </div>
                          </div>

                          {item.recipients && item.recipients.length > 0 && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => setExpandedInternetCallId(isExpanded ? null : item.call_id)}
                                className="w-full px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-black text-slate-700 font-noto flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                              >
                                <Users size={13} className="text-emerald-600" />
                                <span>{isExpanded ? (lang === 'bn' ? 'প্রাপক তালিকা বন্ধ করুন' : 'Hide Recipients') : (lang === 'bn' ? `বিস্তারিত প্রাপক তালিকা (${item.recipients.length})` : `View Recipients (${item.recipients.length})`)}</span>
                                <ChevronDown size={13} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                              </button>

                              {isExpanded && (
                                <div className="mt-2.5 max-h-60 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                                  {item.recipients.map((rec, idx) => (
                                    <div key={`${rec.student_id || ''}_${rec.guardian_phone || idx}`} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                                      <div className="min-w-0">
                                        <p className="font-bold text-slate-800 font-noto truncate">
                                          {resolveRecipientLabel(rec)}
                                        </p>
                                        {rec.guardian_phone && (
                                          <p className="text-[10px] font-mono text-slate-500">{rec.guardian_phone}</p>
                                        )}
                                      </div>
                                      {rec.received ? (
                                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black font-noto shrink-0">
                                          {lang === 'bn' ? 'রিসিভড / শোনা হয়েছে ✓' : 'Received ✓'}
                                        </span>
                                      ) : (
                                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100 text-[10px] font-black font-noto shrink-0">
                                          {lang === 'bn' ? 'পাঠানো হয়েছে' : 'Sent'}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {historySubTab === 'direct_voice' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                {loading ? (
                  <div className="col-span-full flex justify-center py-10"><Loader2 className="animate-spin text-[#2563EB]" size={32} /></div>
                ) : broadcastHistory.length > 0 ? (
                  broadcastHistory.map(h => (
                  <div key={h.id} className="bg-white rounded-[2.2rem] border border-slate-100 shadow-bubble overflow-hidden transition-all">
                    <div className="p-5 cursor-pointer" onClick={() => handleExpandHistory(h)}>
                      <div className="flex justify-between items-start mb-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center text-[#2563EB]">
                            <Send size={18} />
                          </div>
                          <div>
                            <h3 className="font-black text-[#1E3A8A] text-[15px] font-noto">{h.voice_templates?.title || 'Unknown Voice'}</h3>
                            <p className="text-[10px] font-bold text-slate-400 mt-0.5">{new Date(h.created_at).toLocaleString()}</p>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          <div className="flex items-center gap-2">
                            <span className={`text-[9px] font-black uppercase px-2 py-1 rounded-full ${h.status === 'completed' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}>
                              {h.status}
                            </span>
                            {h.status === 'completed' && (
                              <button 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleClaimRefund(h.id);
                                }}
                                className={`w-7 h-7 bg-emerald-50 text-emerald-500 rounded-lg flex items-center justify-center hover:bg-emerald-100 transition-all active:scale-90 ${refundingId === h.id ? 'animate-pulse' : ''}`}
                                title={lang === 'bn' ? 'রিফান্ড নিন' : 'Claim Refund'}
                              >
                                <Zap size={14} />
                              </button>
                            )}
                          </div>
                          <ChevronDown size={16} className={`text-slate-300 transition-transform ${expandedHistoryId === h.id ? 'rotate-180' : ''}`} />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3.5 border-t border-slate-100/80">
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">{t('target', lang)}</p>
                          <p className="text-xs font-black text-[#1E3A8A] capitalize">
                            {h.target_class_name ? h.target_class_name : (
                              h.target_type === 'students' ? t('students', lang, madrasah?.institution_type) :
                              h.target_type === 'staff' ? t('teachers', lang, madrasah?.institution_type) :
                              h.target_type
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">{t('numbers', lang)}</p>
                          <p className="text-xs font-black text-[#1E3A8A]">{h.total_numbers}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">
                            {lang === 'bn' ? 'প্রাথমিক চার্জ' : 'Initial Charge'}
                          </p>
                          <p className="text-xs font-bold text-slate-600">{h.estimated_cost} ৳</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">
                            {lang === 'bn' ? 'প্রকৃত খরচ (নিট)' : 'Actual Cost (Net)'}
                          </p>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-black text-emerald-700">
                              {Math.max(0, Number((h.estimated_cost - Number(h.refunded_amount || 0)).toFixed(2)))} ৳
                            </p>
                            {Number(h.refunded_amount || 0) > 0 && (
                              <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">
                                {lang === 'bn' ? `রিফান্ড: ${h.refunded_amount} ৳` : `Refund: ${h.refunded_amount} ৳`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    
                    {expandedHistoryId === h.id && (
                      <div className="bg-slate-50 p-5 border-t border-slate-100 animate-in slide-in-from-top-2">
                        <div className="flex items-center justify-between mb-4">
                          <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                            <Smartphone size={12} /> {t('call_details', lang)}
                          </h4>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleExpandHistory(h, true);
                            }}
                            disabled={loadingDetails}
                            className="flex items-center gap-1.5 text-[11px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-lg transition-colors border border-blue-100"
                            title={lang === 'bn' ? 'সর্বশেষ রিপোর্ট রিফ্রেশ করুন' : 'Refresh Report'}
                          >
                            <RefreshCw size={12} className={loadingDetails ? 'animate-spin' : ''} />
                            {lang === 'bn' ? 'রিপোর্ট রিফ্রেশ' : 'Refresh Report'}
                          </button>
                        </div>
                        
                        {loadingDetails ? (
                          <div className="flex justify-center py-6"><Loader2 className="animate-spin text-[#2563EB]" size={24} /></div>
                        ) : historyDetails?.error ? (
                          <div className="text-red-500 text-[11px] font-black bg-red-50 p-4 rounded-2xl border border-red-100">
                            {historyDetails.error}
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {(() => {
                              const logs = extractCallLogs(historyDetails);
                              const successStatuses = ['answered', 'completed', 'delivered', 'accepted', 'success', 'picked', 'pickedup', 'picked_up', 'connected', 'complete', 'finished', 'finished_success', 'picked up'];
                              const failureStatuses = [
                                'failed', 'no answer', 'busy', 'cancelled', 'error', 'undelivered', 'rejected', 'declined', 
                                'unanswered', 'timeout', 'no-answer', 'abandoned', 'not_answered', 'notanswered', 
                                'notpicked', 'not_picked', 'missed', 'blocked', 'unavailable', 'not answered', 'not picked',
                                'no-picked', 'no_picked', 'noanswer', 'not-picked', 'reject', 'declined', 'failed-retry', 'failed_retry',
                                'no picked', 'no answered', 'no answer', 'not pick', 'not-pickedup', 'not_pickedup'
                              ];

                              const pendingCallStatuses = ['pending', 'sending', 'processing', 'queued', 'calling', 'ringing', 'dialing', 'in_progress', 'in-progress'];
                              const answeredLogs = logs.filter((log: any) => {
                                const status = (log.status || log.state || log.call_status || '').toLowerCase().trim();
                                const rawDuration = log.duration ?? log.billsec ?? log.duration_sec ?? log.talking_time ?? log.seconds ?? 0;
                                const duration = Number(rawDuration) || 0;
                                return successStatuses.includes(status) || duration > 0;
                              });

                              const failedLogs = logs.filter((log: any) => {
                                const status = (log.status || log.state || log.call_status || '').toLowerCase().trim();
                                const rawDuration = log.duration ?? log.billsec ?? log.duration_sec ?? log.talking_time ?? log.seconds ?? 0;
                                const duration = Number(rawDuration) || 0;
                                return failureStatuses.includes(status) || (duration === 0 && !successStatuses.includes(status) && !pendingCallStatuses.includes(status));
                              });

                              const isBroadcastRunning = ['sending', 'pending', 'processing', 'running', 'queued', 'scheduled', 'broadcasting'].includes(String(h.status || '').toLowerCase());
                              const providerStatus = String(historyDetails?.broadcast?.status || historyDetails?.status || historyDetails?.state || '').toLowerCase();
                              const isProviderRunning = ['sending', 'pending', 'processing', 'running', 'queued', 'scheduled', 'broadcasting'].includes(providerStatus);
                              const isAwajComplete = historyDetails?.isComplete !== false && (historyDetails?.statusDistribution?.pending === 0 || historyDetails?.statusDistribution?.pending === undefined);
                              const hasPendingLogs = logs.some((log: any) => {
                                const status = (log.status || log.state || log.call_status || '').toLowerCase().trim();
                                return pendingCallStatuses.includes(status);
                              });

                              const isStillProcessing = isBroadcastRunning || isProviderRunning || !isAwajComplete || hasPendingLogs;

                              const latestTimestampCandidates = [
                                new Date(h.created_at || 0).getTime(),
                                h.updated_at ? new Date(h.updated_at).getTime() : 0,
                                Number(historyDetails?._latestTimestamp || 0),
                                Number(retryTimestampsRef.current[h.id] || 0)
                              ].filter((t) => Number.isFinite(t) && t > 0);
                              const latestTimeMs = latestTimestampCandidates.length > 0 ? Math.max(...latestTimestampCandidates) : Date.now();
                              const elapsedSeconds = Math.max(0, Math.floor((currentTime - latestTimeMs) / 1000));
                              const COOLDOWN_SECONDS = 120; // 2 minutes wait for final telecom reports
                              const remainingWaitSeconds = Math.max(0, COOLDOWN_SECONDS - elapsedSeconds);
                              const isCooldownActive = remainingWaitSeconds > 0;
                              const canRetry = !isStillProcessing && !isCooldownActive;
                              
                              return (
                                <>
                                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div className="bg-blue-50 p-3 rounded-xl border border-blue-100">
                                      <div className="text-[9px] font-black text-blue-400 uppercase tracking-widest mb-1">Total Calls</div>
                                      <div className="text-lg font-black text-blue-900">{logs.length || h.total_numbers}</div>
                                    </div>
                                    <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-100">
                                      <div className="text-[9px] font-black text-emerald-400 uppercase tracking-widest mb-1">Answered</div>
                                      <div className="text-lg font-black text-emerald-900">{answeredLogs.length}</div>
                                    </div>
                                    <div className="bg-red-50 p-3 rounded-xl border border-red-100">
                                      <div className="text-[9px] font-black text-red-400 uppercase tracking-widest mb-1">Failed</div>
                                      <div className="text-lg font-black text-red-900">{failedLogs.length}</div>
                                    </div>
                                    <div className="bg-slate-100 p-3 rounded-xl border border-slate-200">
                                      <div className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Duration</div>
                                      <div className="text-lg font-black text-slate-900">
                                        {logs.reduce((acc: number, l: any) => acc + (parseInt(l.duration || l.billsec) || 0), 0)}s
                                      </div>
                                    </div>
                                  </div>

                                  {/* Telecom CDR Finalization & Processing Status Notifications */}
                                  {isStillProcessing ? (
                                    <div className="bg-amber-50 border border-amber-200/80 rounded-2xl p-3.5 flex items-start gap-3 text-amber-900">
                                      <Loader2 size={18} className="animate-spin text-amber-600 flex-shrink-0 mt-0.5" />
                                      <div className="flex-1 text-xs">
                                        <p className="font-bold text-amber-950">
                                          {lang === 'bn' ? 'কল ব্রডকাস্ট চলমান রয়েছে (Processing)' : 'Voice broadcast is still running'}
                                        </p>
                                        <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                                          {lang === 'bn'
                                            ? 'টেলিকম অপারেটর সার্ভার থেকে সব কলের চূড়ান্ত ডেলিভারি রিপোর্ট না পাওয়া পর্যন্ত রিট্রাই বাটন সাময়িকভাবে লক থাকবে।'
                                            : 'Retry is locked while calls are actively ringing and telecom CDR reports are finalizing.'}
                                        </p>
                                      </div>
                                    </div>
                                  ) : isCooldownActive ? (
                                    <div className="bg-blue-50 border border-blue-200/80 rounded-2xl p-3.5 flex items-start gap-3 text-blue-900">
                                      <Timer size={18} className="text-blue-600 flex-shrink-0 mt-0.5 animate-pulse" />
                                      <div className="flex-1 text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                          <p className="font-bold text-blue-950">
                                            {lang === 'bn' ? 'টেলিকম সার্ভার থেকে চূড়ান্ত রিপোর্টের অপেক্ষা' : 'Waiting for telecom final CDR sync'}
                                          </p>
                                          <span className="font-mono font-black text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md text-[11px]">
                                            {remainingWaitSeconds}s
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-blue-800 mt-0.5 leading-relaxed">
                                          {lang === 'bn'
                                            ? `সঠিক ডেলিভারি রিপোর্ট পেতে আরও ${remainingWaitSeconds} সেকেন্ড অপেক্ষা করুন। এরপর রিট্রাই বাটন সক্রিয় হবে।`
                                            : `To ensure accurate billing and delivery status, waiting ${remainingWaitSeconds}s for telecom server final sync.`}
                                        </p>
                                      </div>
                                    </div>
                                  ) : failedLogs.length > 0 ? (
                                    <div className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-3 flex items-center gap-2.5 text-emerald-900 text-xs">
                                      <ShieldCheck size={18} className="text-emerald-600 flex-shrink-0" />
                                      <p className="text-[11px] text-emerald-800">
                                        {lang === 'bn'
                                          ? `সব কলের চূড়ান্ত রিপোর্ট সম্পন্ন হয়েছে। আপনি চাইলে ব্যর্থ ${failedLogs.length}টি কলে পুনরায় কল করতে পারেন।`
                                          : `All telecom reports finalized. You can safely retry the ${failedLogs.length} failed calls.`}
                                      </p>
                                    </div>
                                  ) : null}

                                  {failedLogs.length > 0 && (
                                    <div className="flex flex-wrap items-center justify-end mt-4 gap-2">
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleClaimRefund(h.id);
                                        }}
                                        className="px-4 py-2 bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 text-xs font-black flex items-center gap-2 shadow-sm transition-all active:scale-95"
                                      >
                                        <Zap size={14} />
                                        {lang === 'bn' ? 'রিফান্ড নিন' : 'Claim Refund'}
                                      </button>

                                      {canRetry ? (
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRetryFailed(h, failedLogs);
                                          }}
                                          className="px-4 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 text-xs font-black flex items-center gap-2 shadow-md transition-all active:scale-95 animate-in fade-in"
                                        >
                                          <RefreshCw size={14} />
                                          {lang === 'bn' ? `ব্যর্থ ${failedLogs.length}টি কল পুনরায় করুন` : `Retry ${failedLogs.length} Failed Calls`}
                                        </button>
                                      ) : (
                                        <button
                                          disabled
                                          className="px-4 py-2 bg-slate-100 text-slate-400 border border-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-not-allowed shadow-none"
                                          title={isStillProcessing 
                                            ? (lang === 'bn' ? 'কল শেষ না হওয়া পর্যন্ত রিট্রাই লক' : 'Retry locked while processing') 
                                            : (lang === 'bn' ? `চূড়ান্ত রিপোর্টের অপেক্ষা: ${remainingWaitSeconds} সেকেন্ড` : `Waiting for report: ${remainingWaitSeconds}s`)}
                                        >
                                          <Lock size={13} className="text-slate-400" />
                                          {isStillProcessing ? (
                                            <span>{lang === 'bn' ? 'রিট্রাই লক (প্রসেসিং হচ্ছে)' : 'Retry Locked (Processing)'}</span>
                                          ) : (
                                            <span>{lang === 'bn' ? `রিট্রাই লক (${remainingWaitSeconds}s অপেক্ষা)` : `Retry Locked (${remainingWaitSeconds}s)`}</span>
                                          )}
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  <div className="space-y-2 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
                                    {logs.length > 0 ? (
                                      logs.map((log: any, idx: number) => {
                                        let phone = extractPhoneFromLog(log);
                                        
                                        if (!phone) phone = 'Unknown';
                                        
                                        if (phone === 'Unknown') {
                                          console.log('Could not find phone in log object:', log);
                                        }
                                        
                                        const normalizePhone = (p: string) => {
                                          if (!p || p === 'Unknown') return '';
                                          const digits = p.replace(/[^0-9]/g, '');
                                          if (digits.length === 11 && digits.startsWith('01')) return digits;
                                          if (digits.length === 13 && digits.startsWith('8801')) return digits.substring(2);
                                          if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
                                          return digits;
                                        };
                                        
                                        const normPhone = normalizePhone(phone);
                                        const studentInfo = (studentNamesMap as any)[normPhone];
                                        const studentName = studentInfo?.name || '';
                                        const rollNo = studentInfo?.roll || '';
                                        const status = (log.status || log.state || log.call_status || 'Unknown').toLowerCase();
                                        const duration = log.duration || log.billsec || 0;
                                        
                                        let statusColor = 'text-slate-500 bg-slate-100';
                                        if (['answered', 'success', 'completed'].includes(status)) statusColor = 'text-emerald-700 bg-emerald-100';
                                        else if (['failed', 'no answer', 'busy', 'cancelled', 'rejected', 'declined'].includes(status)) statusColor = 'text-red-700 bg-red-100';
                                        
                                        return (
                                          <div key={idx} className="flex items-center justify-between gap-2.5 bg-white p-2.5 sm:p-3 rounded-2xl border border-slate-100 shadow-sm min-w-0">
                                            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                                              <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${statusColor.replace('text-', 'bg-').replace('700', '100').replace('bg-', 'text-')}`}>
                                                {['answered', 'success', 'completed'].includes(status) ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                                              </div>
                                              <div>
                                                <p className="font-black text-[#1E3A8A] text-xs truncate">
                                                  {studentName ? (
                                                    <>
                                                      {studentName}
                                                      {rollNo && <span className="ml-2 text-[10px] text-slate-400 font-bold">({lang === 'bn' ? 'রোল' : 'Roll'}: {rollNo})</span>}
                                                    </>
                                                  ) : phone}
                                                </p>
                                                {(studentName || duration > 0) && (
                                                  <p className="text-[9px] text-slate-400 font-bold">
                                                    {studentName ? phone : ''}
                                                    {studentName && duration > 0 ? ' • ' : ''}
                                                    {duration > 0 ? `${duration} sec` : ''}
                                                  </p>
                                                )}
                                              </div>
                                            </div>
                                            <span className={`text-[9px] font-black uppercase px-2 py-0.5 sm:py-1 rounded-full shrink-0 ${statusColor}`}>
                                              {status}
                                            </span>
                                          </div>
                                        );
                                      })
                                    ) : historyDetails?.broadcast && !historyDetails.isComplete ? (
                                      <div className="bg-amber-50 p-6 border border-amber-100 rounded-2xl text-center space-y-3">
                                        <div className="text-amber-500 font-black mb-1">
                                          <Loader2 className="w-8 h-8 mx-auto animate-spin" />
                                        </div>
                                        <p className="text-amber-700 font-bold text-sm">
                                          {lang === 'bn' ? 'ব্রডকাস্টটি এখনও চলছে...' : 'Broadcast is still in progress...'}
                                        </p>
                                        {historyDetails.broadcast.listenerCount !== undefined && (
                                          <div className="text-amber-800 text-xs font-black bg-amber-100/50 inline-block px-3 py-1.5 rounded-full">
                                            {historyDetails.broadcast.completeCount} / {historyDetails.broadcast.listenerCount} {lang === 'bn' ? 'কল সম্পন্ন হয়েছে' : 'calls completed'}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="text-center py-6 text-slate-400 text-[10px] font-black uppercase tracking-widest">
                                        {t('no_logs', lang)}
                                      </div>
                                    )}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="col-span-full text-center py-20 bg-slate-50 rounded-[3rem] border-2 border-dashed border-slate-200">
                   <p className="text-slate-400 font-black text-[10px] uppercase tracking-widest">{t('no_history', lang)}</p>
                </div>
              )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'recharge' && (
          <div className="animate-in fade-in slide-in-from-bottom-6 duration-700">
            <PaymentCheckout 
              lang={lang}
              madrasah={madrasah!}
              module="voice"
              onSuccess={(trx) => {
                fetchWalletBalance();
                fetchUserTransactions();
                if (triggerRefresh) triggerRefresh();
                setActiveTab('history');
              }}
              onCancel={() => setActiveTab('broadcast')}
              metadata={{ source: 'voice_broadcast_page' }}
            />
            
            <div className="mt-12 space-y-4">
               <h2 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-3 flex items-center gap-2">
                  <History size={12} /> {t('recharge_history', lang)}
               </h2>
               <div className="grid grid-cols-1 gap-2.5">
                 {isFetchingTransactions ? (
                   <div className="flex justify-center py-10"><Loader2 className="animate-spin text-emerald-600" size={24} /></div>
                 ) : (() => {
                   const rechargeTransactions = userTransactions.filter(tr => {
                     const txId = (tr.transaction_id || '').toUpperCase();
                     const desc = (tr.description || '').toLowerCase();
                     return !txId.startsWith('ADD_REFUND_') && 
                            !txId.startsWith('REFUND_') && 
                            !txId.startsWith('CORRECT_VOICE_') && 
                            !desc.includes('refund') && 
                            !desc.includes('correction') && 
                            !desc.includes('deducted');
                   });
                   
                   return rechargeTransactions.length > 0 ? rechargeTransactions.map(tr => {
                     const isEpsTrx = tr.metadata?.payment_gateway === 'eps' || Boolean(tr.metadata?.merchant_transaction_id);
                     const canVerifyEps = isEpsTrx && (tr.status === 'pending' || tr.status === 'rejected');
                     const isVerifying = verifyingTrxId === tr.id;
                     return (
                     <div key={tr.id} className="bg-white p-4 rounded-[1.8rem] border border-slate-100 flex items-center justify-between gap-3 shadow-bubble">
                       <div className="min-w-0 flex-1">
                         <div className="flex items-center gap-2 flex-wrap">
                           <p className="text-[15px] font-black leading-none text-slate-800">{tr.amount} ৳</p>
                           <span className={`text-[8px] font-black uppercase px-2 py-0.5 rounded-full ${tr.status === "approved" ? "bg-emerald-50 text-emerald-600" : tr.status === "pending" ? "bg-orange-50 text-orange-600" : "bg-red-50 text-red-600"}`}>
                             {tr.status === "approved" ? (lang === "bn" ? "অনুমোদিত" : "Approved") :
                              tr.status === "pending" ? (lang === "bn" ? "অপেক্ষমান" : "Pending") :
                              (lang === "bn" ? "প্রত্যাখ্যাত" : "Rejected")}
                           </span>
                           {tr.metadata?.payment_method && (
                             <span className="text-[8px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                               {tr.metadata.payment_method}
                             </span>
                           )}
                         </div>
                         <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                            <Clock size={10} className="text-slate-400" />
                            <p className="text-[10px] font-bold text-slate-400">{new Date(tr.created_at).toLocaleDateString("bn-BD")}</p>
                            {tr.metadata?.balance_after !== undefined && (
                              <span className="text-[9px] font-black text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">
                                {lang === "bn" ? `ব্যালেন্স: ${tr.metadata.balance_after} ৳` : `Bal: ${tr.metadata.balance_after} ৳`}
                              </span>
                            )}
                         </div>
                       </div>
                       <div className="text-right flex flex-col items-end gap-1.5 shrink-0">
                          <p className="text-[9px] font-black text-emerald-600 uppercase tracking-tighter opacity-70">TrxID: {tr.transaction_id}</p>
                          {tr.sender_phone && tr.sender_phone !== "Admin" && tr.sender_phone !== "SYSTEM" ? (
                            <p className="text-[8px] font-bold text-slate-400">{tr.sender_phone}</p>
                          ) : null}
                          {canVerifyEps && (
                            <button
                              type="button"
                              disabled={Boolean(verifyingTrxId)}
                              onClick={() => handleVerifyEpsTransaction(tr)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-black transition-all active:scale-95 disabled:opacity-50"
                            >
                              {isVerifying ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : (
                                <RefreshCw size={11} />
                              )}
                              <span>{lang === 'bn' ? 'যাচাই করুন' : 'Verify'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                     );
                   }) : (
                     <div className="text-center py-10 rounded-[2.5rem] border border-dashed bg-slate-50 border-slate-200">
                        <p className="text-slate-400 text-[9px] font-black uppercase tracking-widest">{lang === 'bn' ? 'কোনো রিচার্জ রেকর্ড নেই' : 'No recharge records'}</p>
                     </div>
                   );
                 })()}
               </div>
            </div>
          </div>
        )}
      </div>

    </div>

      {statusModal.show && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[3.5rem] p-10 text-center shadow-[0_50px_120px_rgba(0,0,0,0.15)] border border-slate-50 animate-in zoom-in-95 duration-500 relative overflow-hidden">
             
             <div className="relative mb-8">
                <div className={`w-24 h-24 rounded-full flex items-center justify-center mx-auto border-4 shadow-inner relative z-10 transition-all duration-700 ${
                  statusModal.type === 'balance' ? 'bg-orange-50 text-orange-500 border-orange-100' :
                  statusModal.type === 'info' ? 'bg-amber-50 text-amber-500 border-amber-100' :
                  statusModal.type === 'success' ? 'bg-green-50 text-green-500 border-green-100' :
                  'bg-red-50 text-red-500 border-red-100'
                }`}>
                  {statusModal.type === 'balance' ? <Zap size={54} strokeWidth={2.5} fill="currentColor" /> :
                   statusModal.type === 'info' ? <Clock size={50} strokeWidth={2.5} /> :
                   statusModal.type === 'success' ? <CheckCircle2 size={54} strokeWidth={2.5} /> :
                   <AlertCircle size={54} strokeWidth={2.5} />}
                </div>
                {statusModal.type !== 'success' && (
                  <div className={`absolute inset-0 rounded-full animate-ping opacity-20 mx-auto w-24 h-24 ${statusModal.type === 'balance' ? 'bg-orange-400' : statusModal.type === 'info' ? 'bg-amber-400' : 'bg-red-400'}`}></div>
                )}
             </div>

             <h3 className="text-[24px] font-black text-[#2E0B5E] font-noto leading-tight tracking-tight">{statusModal.title}</h3>
             <p className="text-[13px] font-bold text-slate-500 mt-3 font-noto px-2 leading-relaxed">
               {statusModal.message}
             </p>
             
             <div className="flex flex-col gap-3 mt-10">
                {statusModal.type === 'balance' ? (
                  <>
                    {onlinePaymentEnabled ? (
                      <button 
                        onClick={() => { setStatusModal({ ...statusModal, show: false }); setActiveTab('recharge'); }} 
                        className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-xl shadow-blue-100 active:scale-95 transition-all text-sm uppercase tracking-[0.1em] flex items-center justify-center gap-3"
                      >
                        <Zap size={18} fill="currentColor" /> {lang === 'bn' ? 'রিচার্জ করুন' : 'Recharge Now'}
                      </button>
                    ) : (
                      <p className="text-[11px] font-bold text-amber-600 bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 font-noto">
                        {lang === 'bn' ? 'অনলাইন রিচার্জ বর্তমানে বন্ধ আছে। ব্যালেন্সের জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।' : 'Online recharge is currently disabled. Please contact admin for balance.'}
                      </p>
                    )}
                    <button 
                      onClick={() => setStatusModal({ ...statusModal, show: false })} 
                      className="w-full py-4 bg-slate-50 text-slate-400 font-black rounded-full text-[11px] uppercase tracking-widest active:scale-95 transition-all"
                    >
                      {lang === 'bn' ? (onlinePaymentEnabled ? 'বাতিল' : 'ঠিক আছে') : (onlinePaymentEnabled ? 'Cancel' : 'OK')}
                    </button>
                  </>
                ) : (
                  <button 
                    onClick={() => setStatusModal({ ...statusModal, show: false })} 
                    className="w-full py-5 bg-[#2563EB] text-white font-black rounded-full shadow-xl shadow-blue-100 active:scale-95 transition-all text-sm uppercase tracking-[0.1em]"
                  >
                    {lang === 'bn' ? 'ঠিক আছে' : 'Got it'}
                  </button>
                )}
             </div>
          </div>
        </div>,
        document.body
      )}

      {retryModal.show && createPortal(
        <div className="modal-overlay bg-[#080A12]/60 backdrop-blur-xl animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[3rem] p-8 shadow-[0_40px_100px_rgba(37,99,235,0.15)] animate-in zoom-in-95 duration-500">
            <div className="flex flex-col items-center text-center space-y-4 mb-8">
              <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center shadow-inner border border-blue-100">
                <RefreshCw size={32} />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-black text-slate-800 font-noto">
                  {lang === 'bn' ? 'পুনরায় কল করুন' : 'Retry Call'}
                </h3>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest px-4">
                  {lang === 'bn' ? `${retryModal.phoneNumbers.length} টি ব্যর্থ কল আবার করা হবে` : `Will retry ${retryModal.phoneNumbers.length} failed calls`}
                </p>
              </div>
            </div>

            <div className="space-y-4 mb-8">
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">
                  {lang === 'bn' ? 'ভয়েস টেম্পলেট' : 'Voice Template'}
                </label>
                <div className="relative group">
                  <select 
                    value={retryModal.voiceId} 
                    onChange={(e) => setRetryModal({...retryModal, voiceId: e.target.value})}
                    className="w-full h-14 pl-6 pr-12 bg-slate-50 border-2 border-slate-100 rounded-2xl text-sm font-bold text-slate-700 appearance-none focus:outline-none focus:border-blue-200 transition-all cursor-pointer group-hover:border-slate-200"
                  >
                    <option value="">{lang === 'bn' ? 'ভয়েস সিলেক্ট করুন' : 'Select Voice'}</option>
                    {voices.map(v => (
                      <option key={v.id} value={v.id}>{v.title || v.name}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-6 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none group-hover:text-slate-600 transition-colors" size={20} />
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4">
                  {lang === 'bn' ? 'সেন্ডার আইডি' : 'Sender ID'}
                </label>
                <div className="relative group">
                  <select 
                    value={retryModal.senderId} 
                    onChange={(e) => setRetryModal({...retryModal, senderId: e.target.value})}
                    className="w-full h-14 pl-6 pr-12 bg-slate-50 border-2 border-slate-100 rounded-2xl text-sm font-bold text-slate-700 appearance-none focus:outline-none focus:border-blue-200 transition-all cursor-pointer group-hover:border-slate-200"
                  >
                    <option value="">{lang === 'bn' ? 'সেন্ডার সিলেক্ট করুন' : 'Select Sender'}</option>
                    {senders.map(s => (
                      <option 
                        key={s.id || s.callingNumber || s.caller_id} 
                        value={s.id || s.callingNumber || s.caller_id}
                      >
                        {s.callingNumber || s.caller_id || s.sender_id || s.name || s.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-6 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none group-hover:text-slate-600 transition-colors" size={20} />
                </div>
              </div>

              <div className="bg-blue-50/50 p-4 rounded-2xl border border-blue-50 text-center">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">
                  {lang === 'bn' ? 'মোট আনুমানিক খরচ' : 'Total Estimated Cost'}
                </span>
                <span className="text-xl font-black text-blue-600">
                  {Number(retryModal.phoneNumbers.length * voiceRate * getPulsesForVoice(retryModal.voiceId)).toFixed(2)} ৳
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <button 
                onClick={executeRetry}
                disabled={IS_VOICE_BROADCAST_DISABLED || isRetrying}
                className={`w-full py-5 font-black rounded-full shadow-xl transition-all text-sm uppercase tracking-widest flex items-center justify-center gap-3 ${
                  IS_VOICE_BROADCAST_DISABLED
                    ? 'bg-slate-400 text-white cursor-not-allowed opacity-70'
                    : 'bg-[#2563EB] text-white shadow-blue-100 active:scale-95 disabled:opacity-50'
                }`}
              >
                {isRetrying ? (
                  <Loader2 className="animate-spin" size={20} />
                ) : (
                  <><Send size={18} /> {IS_VOICE_BROADCAST_DISABLED ? (lang === 'bn' ? 'ব্রডকাস্ট অফ আছে' : 'Broadcast Disabled') : (lang === 'bn' ? 'Retry কল শুরু করুন' : 'Start Retry')}</>
                )}
              </button>
              <button 
                onClick={() => setRetryModal({ ...retryModal, show: false })} 
                disabled={isRetrying}
                className="w-full py-4 bg-slate-50 text-slate-400 font-black rounded-full text-sm uppercase tracking-widest active:scale-95 transition-all"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showDeleteConfirm && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[3.5rem] p-10 shadow-[0_40px_100px_rgba(239,68,68,0.2)] border border-red-50 text-center space-y-6 animate-in zoom-in-95 duration-500">
             <div className="w-20 h-20 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto shadow-inner border border-red-100">
                <AlertTriangle size={40} />
             </div>
             <div>
                <h3 className="text-xl font-black text-slate-800 font-noto">{t('confirm_delete', lang)}</h3>
                <p className="text-[11px] font-bold text-slate-400 mt-2 uppercase tracking-wider px-4 leading-relaxed">
                  {lang === 'bn' ? `আপনি কি নিশ্চিত যে আপনি "${showDeleteConfirm.title}" ডিলিট করতে চান?` : `Are you sure you want to delete "${showDeleteConfirm.title}"?`}
                </p>
             </div>
             <div className="flex flex-col gap-3 pt-2">
                <button 
                  onClick={handleDeleteVoice} 
                  disabled={isDeleting} 
                  className="w-full py-5 bg-red-500 text-white font-black rounded-full shadow-xl shadow-red-100 active:scale-95 transition-all flex items-center justify-center text-md gap-3"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={22} /> : (
                    <><Trash2 size={20} /> {t('delete', lang)}</>
                  )}
                </button>
                <button 
                  onClick={() => setShowDeleteConfirm(null)} 
                  disabled={isDeleting}
                  className="w-full py-4 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-sm uppercase tracking-widest"
                >
                  {t('cancel', lang)}
                </button>
             </div>
          </div>
        </div>,
        document.body
      )}

      {historyDeleteConfirm && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[3.5rem] p-10 shadow-[0_40px_100px_rgba(239,68,68,0.2)] border border-red-50 text-center space-y-6 animate-in zoom-in-95 duration-500">
             <div className="w-20 h-20 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto shadow-inner border border-red-100">
                <AlertTriangle size={40} />
             </div>
             <div>
                <h3 className="text-xl font-black text-slate-800 font-noto">{t('confirm_delete', lang)}</h3>
                <p className="text-[11px] font-bold text-slate-400 mt-2 uppercase tracking-wider px-4 leading-relaxed">
                  {lang === 'bn' ? 'আপনি কি নিশ্চিতভাবে এই ব্রডকাস্ট ইতিহাস ডিলিট করতে চান?' : 'Are you sure you want to delete this broadcast history?'}
                </p>
             </div>
             <div className="flex flex-col gap-3 pt-2">
                <button 
                  onClick={confirmDeleteHistory} 
                  disabled={isDeleting} 
                  className="w-full py-5 bg-red-500 text-white font-black rounded-full shadow-xl shadow-red-100 active:scale-95 transition-all flex items-center justify-center text-md gap-3"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={22} /> : (
                    <><Trash2 size={20} /> {t('delete', lang)}</>
                  )}
                </button>
                <button 
                  onClick={() => setHistoryDeleteConfirm(null)} 
                  disabled={isDeleting}
                  className="w-full py-4 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-sm uppercase tracking-widest"
                >
                  {t('cancel', lang)}
                </button>
             </div>
          </div>
        </div>,
        document.body
      )}

      {internetHistoryDeleteConfirm && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[3.5rem] p-10 shadow-[0_40px_100px_rgba(239,68,68,0.2)] border border-red-50 text-center space-y-6 animate-in zoom-in-95 duration-500">
             <div className="w-20 h-20 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto shadow-inner border border-red-100">
                <AlertTriangle size={40} />
             </div>
             <div>
                <h3 className="text-xl font-black text-slate-800 font-noto">{t('confirm_delete', lang)}</h3>
                <p className="text-xs font-bold text-slate-500 mt-2 px-3 leading-relaxed font-noto">
                  {lang === 'bn'
                    ? `"${internetHistoryDeleteConfirm.title}" ইন্টারনেট ভয়েস কল রেকর্ডটি কি স্থায়ীভাবে মুছে ফেলতে চান?`
                    : `Are you sure you want to delete "${internetHistoryDeleteConfirm.title}" from Internet Voice Call history?`}
                </p>
             </div>
             <div className="flex flex-col gap-3 pt-2">
                <button 
                  onClick={confirmDeleteInternetHistory} 
                  disabled={isDeletingInternetHistory} 
                  className="w-full py-5 bg-red-500 text-white font-black rounded-full shadow-xl shadow-red-100 active:scale-95 transition-all flex items-center justify-center text-md gap-3 cursor-pointer"
                >
                  {isDeletingInternetHistory ? <Loader2 className="animate-spin" size={22} /> : (
                    <><Trash2 size={20} /> {t('delete', lang)}</>
                  )}
                </button>
                <button 
                  onClick={() => setInternetHistoryDeleteConfirm(null)} 
                  disabled={isDeletingInternetHistory}
                  className="w-full py-4 bg-slate-50 text-slate-400 font-black rounded-full active:scale-95 transition-all text-sm uppercase tracking-widest cursor-pointer"
                >
                  {t('cancel', lang)}
                </button>
             </div>
          </div>
        </div>,
        document.body
      )}

      {assignModalVoice && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300 z-[9999] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-[2.5rem] p-6 sm:p-8 shadow-bubble border border-slate-100 space-y-6 animate-in zoom-in-95 duration-300 relative">
            <button 
              onClick={() => { setAssignModalVoice(null); setSelectedBranchIds([]); }} 
              className="absolute top-6 right-6 w-9 h-9 bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            >
              <X size={20} />
            </button>

            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 bg-purple-50 text-purple-600 rounded-2xl flex items-center justify-center border border-purple-100">
                <Building2 size={24} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-800 font-noto">
                  {lang === 'bn' ? 'শাখা একাউন্টে ভয়েস বার্তা এসাইন' : 'Assign Voice to Branch'}
                </h3>
                <p className="text-xs font-bold text-slate-500 mt-0.5 font-noto">
                  {assignModalVoice.title}
                </p>
              </div>
            </div>

            {assignVoiceSuccess ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-sm flex items-center gap-2.5 animate-in fade-in">
                <CheckCircle2 size={20} className="text-emerald-600 flex-shrink-0" />
                <span>{assignVoiceSuccess}</span>
              </div>
            ) : null}

            {assignVoiceError ? (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 font-bold text-sm flex items-center gap-2.5 animate-in fade-in">
                <AlertCircle size={20} className="text-red-600 flex-shrink-0" />
                <span>{assignVoiceError}</span>
              </div>
            ) : null}

            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <label className="text-[11px] font-black text-slate-400 uppercase tracking-widest font-noto">
                  {isSuperAdmin 
                    ? (lang === 'bn' ? 'প্রতিষ্ঠান নির্বাচন করুন' : 'Select Target Institution') 
                    : (lang === 'bn' ? 'শাখা নির্বাচন করুন' : 'Select Target Branches')}
                </label>
                {!isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedBranchIds.length === childBranches.length) {
                        setSelectedBranchIds([]);
                      } else {
                        setSelectedBranchIds(childBranches.map(b => b.id));
                      }
                    }}
                    className="text-xs font-bold text-purple-600 hover:text-purple-700 cursor-pointer font-noto"
                  >
                    {selectedBranchIds.length === childBranches.length ? (lang === 'bn' ? 'সব আনসেলেক্ট করুন' : 'Deselect All') : (lang === 'bn' ? 'সবগুলো সিলেক্ট করুন' : 'Select All')}
                  </button>
                )}
              </div>

              <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                {(isSuperAdmin ? allInstitutions : childBranches).map(inst => {
                  const isChecked = selectedBranchIds.includes(inst.id);
                  return (
                    <div
                      key={inst.id}
                      onClick={() => {
                        if (isSuperAdmin) {
                          setSelectedBranchIds([inst.id]);
                        } else {
                          if (isChecked) {
                            setSelectedBranchIds(selectedBranchIds.filter(id => id !== inst.id));
                          } else {
                            setSelectedBranchIds([...selectedBranchIds, inst.id]);
                          }
                        }
                      }}
                      className={`p-3.5 rounded-2xl border flex items-center justify-between cursor-pointer transition-all ${
                        isChecked ? 'bg-purple-50/70 border-purple-300 text-purple-900 shadow-sm' : 'bg-slate-50 border-slate-100 hover:bg-slate-100/80 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-5 h-5 rounded-lg border flex items-center justify-center transition-all ${isChecked ? 'bg-purple-600 border-purple-600 text-white' : 'border-slate-300 bg-white'}`}>
                          {isChecked && <Check size={14} strokeWidth={3} />}
                        </div>
                        <div>
                          <p className="text-xs font-black font-noto">{inst.name}</p>
                          <p className="text-[10px] font-bold text-slate-400">{inst.phone || inst.address || 'প্রতিষ্ঠান'}</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-500 font-noto">
                        {isSuperAdmin ? (lang === 'bn' ? 'প্রতিষ্ঠান' : 'Portal') : (lang === 'bn' ? 'শাখা' : 'Branch')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => { setAssignModalVoice(null); setSelectedBranchIds([]); }}
                className="w-1/3 py-3.5 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-2xl text-xs transition-all cursor-pointer"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleAssignVoiceToBranches}
                disabled={assigningVoiceModal || selectedBranchIds.length === 0}
                className="w-2/3 py-3.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-black rounded-2xl text-xs shadow-lg shadow-purple-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {assigningVoiceModal ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
                <span>{lang === 'bn' ? `এসাইন করুন (${selectedBranchIds.length})` : `Assign (${selectedBranchIds.length})`}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showUploadModal && createPortal(
        <div className="fixed inset-0 z-[9999] bg-[#080A12]/55 backdrop-blur-md flex items-end sm:items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg max-h-[90dvh] sm:max-h-[88dvh] rounded-3xl sm:rounded-[2.25rem] shadow-2xl border border-slate-100 flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 relative">
            {/* Fixed Top Header */}
            <div className="shrink-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 sm:w-11 sm:h-11 bg-blue-50 text-[#2563EB] rounded-2xl flex items-center justify-center border border-blue-100 shrink-0">
                  <Mic size={21} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-black text-[#1E3A8A] font-noto truncate">
                    {lang === 'bn' ? 'নতুন ভয়েস বার্তা যোগ করুন' : 'Add New Voice Message'}
                  </h3>
                  <p className="text-[11px] sm:text-xs font-bold text-slate-400 mt-0.5 font-noto">
                    {isSuperAdmin 
                      ? (lang === 'bn' ? 'সরাসরি আপলোড ও অনুমোদন' : 'Direct upload and approval') 
                      : (lang === 'bn' ? 'আপলোডকৃত ভয়েসটি সুপার এডমিন অনুমোদনের পর ব্যবহৃত হবে' : 'Uploaded voice will be pending Super Admin approval')}
                  </p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => {
                  if (isRecording) stopRecording();
                  setShowUploadModal(false);
                }} 
                className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable Middle Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-3.5 sm:py-4 space-y-3.5">
              {canUseInternetVoiceCall && (
                <div className="p-2.5 sm:p-3 rounded-2xl bg-blue-50/80 border border-blue-200/80 flex items-start gap-2 text-left">
                  <Info size={15} className="text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] sm:text-xs font-bold text-blue-900 font-noto leading-relaxed">
                    {lang === 'bn'
                      ? 'একবার ভয়েস আপলোড করলেই অনুমোদনের পর ডিরেক্ট মোবাইল কল (জিএসএম) এবং ফ্রি ইন্টারনেট ভয়েস কল — উভয় জায়গাতেই ব্যবহার করা যাবে।'
                      : 'Once approved, this voice can be used for both Direct Mobile Call (GSM) and Free Internet Voice Call.'}
                  </p>
                </div>
              )}

              <div>
                <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest px-1 mb-1 block font-noto">
                  {lang === 'bn' ? 'ভয়েস এর শিরোনাম / বিষয় *' : 'Voice Title / Subject *'}
                </label>
                <input 
                  type="text" 
                  placeholder={lang === 'bn' ? 'যেমন: ফি জমার তাগাদা বার্তা' : 'e.g. Fee Due Notice Voice'}
                  value={uploadName}
                  onChange={(e) => setUploadName(e.target.value)}
                  className="w-full h-11 sm:h-12 px-4 rounded-2xl bg-slate-50 border border-slate-200 font-bold text-sm text-slate-800 focus:outline-none focus:border-blue-500 transition-all font-noto"
                />
              </div>

              <div className="space-y-2.5">
                <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest px-1 block font-noto">
                  {canApproveVoice
                    ? (lang === 'bn' ? 'অডিও ইনপুট বা সরাসরি রেকর্ড করুন *' : 'Audio Input or Live Record *')
                    : (lang === 'bn' ? 'অডিও ফাইল নির্বাচন করুন (MP3, WAV, M4A, OGG) *' : 'Select Audio File (MP3, WAV, M4A, OGG) *')}
                </label>

                {/* Sleek Recording & Upload Zone Card */}
                <div className="bg-gradient-to-br from-slate-50 to-blue-50/40 p-3.5 sm:p-4 rounded-3xl border-2 border-dashed border-blue-200/80 text-center space-y-3 shadow-xs">
                  {/* Live Recording: Available for Super Admin / Voice Approvers */}
                  {canApproveVoice && (
                    <div className="flex items-center justify-center gap-3">
                      {!isRecording ? (
                        <button 
                          type="button" 
                          onClick={startRecording}
                          className="px-5 py-3 rounded-full bg-red-600 hover:bg-red-700 text-white font-black text-xs flex items-center gap-2 active:scale-95 transition-all shadow-md shadow-red-200 cursor-pointer font-noto"
                        >
                          <Mic size={17} className="animate-pulse" />
                          <span>{lang === 'bn' ? 'মাইক্রোফোনে রেকর্ড শুরু করুন' : 'Start Live Recording'}</span>
                        </button>
                      ) : (
                        <button 
                          type="button" 
                          onClick={stopRecording}
                          className="px-5 py-3 rounded-full bg-red-700 hover:bg-red-800 text-white font-black text-xs flex items-center gap-2 active:scale-95 transition-all cursor-pointer animate-pulse font-noto shadow-lg shadow-red-300"
                        >
                          <Square size={15} />
                          <span>{lang === 'bn' ? `রেকর্ডিং থামান (${Math.floor(recordingTime / 60)}:${('0' + (recordingTime % 60)).slice(-2)})` : `Stop Recording (${recordingTime}s)`}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {!uploadFile && (
                    <>
                      {canApproveVoice && (
                        <div className="relative flex items-center justify-center my-1.5">
                          <div className="border-t border-slate-200 w-full" />
                          <span className="bg-slate-50 px-3 text-[10px] font-black text-slate-400 uppercase tracking-widest absolute font-noto">
                            {lang === 'bn' ? 'অথবা অডিও ফাইল আপলোড করুন' : 'OR Upload Audio File'}
                          </span>
                        </div>
                      )}

                      {!canApproveVoice ? (
                        <label className="cursor-pointer flex flex-col items-center justify-center gap-2 px-4 py-5 rounded-2xl bg-white border-2 border-blue-100 hover:border-blue-400 text-slate-700 font-bold text-xs shadow-sm transition-all w-full font-noto group hover:shadow-md">
                          <div className="w-11 h-11 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center group-hover:scale-110 transition-transform shadow-xs">
                            <Upload size={20} />
                          </div>
                          <span className="text-sm font-black text-[#1E3A8A]">
                            {lang === 'bn' ? 'মোবাইল বা কম্পিউটার থেকে অডিও ফাইল বেছে নিন' : 'Choose Audio File from Device'}
                          </span>
                          <span className="text-[11px] font-bold text-slate-400">
                            {lang === 'bn' ? 'সাপোর্টেড ফরম্যাট: MP3, WAV, M4A, OGG, AAC' : 'Supported: MP3, WAV, M4A, OGG, AAC'}
                          </span>
                          <input 
                            type="file" 
                            accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac,.webm" 
                            className="hidden" 
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setRecordingTime(0);
                                setPreviewSpeed(1.0);
                                setUploadFile(e.target.files[0]);
                              }
                            }} 
                          />
                        </label>
                      ) : (
                        <label className="cursor-pointer inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-white border-2 border-blue-100 hover:border-blue-400 text-slate-700 font-bold text-xs shadow-sm transition-all w-full font-noto group">
                          <Upload size={17} className="text-[#2563EB] group-hover:scale-110 transition-transform" />
                          <span>{lang === 'bn' ? 'কম্পিউটার/মোবাইল থেকে বাছুন (MP3, WAV, M4A, OGG)' : 'Choose Audio File (MP3, WAV, M4A, OGG)'}</span>
                          <input 
                            type="file" 
                            accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac,.webm" 
                            className="hidden" 
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setRecordingTime(0);
                                setPreviewSpeed(1.0);
                                setUploadFile(e.target.files[0]);
                              }
                            }} 
                          />
                        </label>
                      )}
                    </>
                  )}

                  {!uploadFile && (
                    <div className="pt-0.5">
                      <a
                        href="https://deevox.deenora.app/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2 p-2.5 rounded-2xl bg-purple-50/80 hover:bg-purple-100 text-purple-700 font-bold text-xs transition-all w-full border border-purple-100 group font-noto"
                      >
                        <Sparkles size={14} className="text-purple-600 animate-pulse group-hover:scale-110 transition-transform shrink-0" />
                        <span>{lang === 'bn' ? 'টেক্সট থেকে এআই ভয়েস তৈরি করতে চান? Deevox-এ যান' : 'Want to generate AI voice from text? Open Deevox'}</span>
                        <ExternalLink size={12} className="text-purple-400 group-hover:text-purple-600 shrink-0" />
                      </a>
                    </div>
                  )}

                  {/* Recorded / Selected Audio Live Preview Player */}
                  {uploadFile && (
                    <div className="p-3 sm:p-3.5 bg-gradient-to-br from-blue-50 to-indigo-50/80 rounded-2xl border-2 border-blue-300/80 space-y-2.5 shadow-sm text-left animate-in fade-in zoom-in-95">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 overflow-hidden">
                          <div className="w-8 h-8 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-md">
                            <Mic size={16} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-800 truncate font-noto">{uploadFile.name}</p>
                            <p className="text-[10px] font-bold text-slate-500 font-noto">
                              {(uploadFile.size / (1024 * 1024)).toFixed(2)} MB • {recordingTime > 0 ? `${recordingTime}s Recorded` : 'Audio File Loaded'}
                            </p>
                          </div>
                        </div>
                        <button 
                          type="button" 
                          onClick={() => { setUploadFile(null); setRecordingTime(0); setPreviewSpeed(1.0); setPreviewAudioPlaying(false); }} 
                          className="w-7 h-7 rounded-full bg-red-50 text-red-500 hover:bg-red-100 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                          title="বাতিল করুন"
                        >
                          <X size={15} />
                        </button>
                      </div>

                      {/* Audio Player & Speed Controller */}
                      {previewObjectUrl && (
                        <div className="bg-white p-3 rounded-2xl border border-blue-100/90 space-y-2.5 shadow-xs">
                          <div className="flex items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                if (previewAudioRef.current) {
                                  if (previewAudioPlaying) {
                                    previewAudioRef.current.pause();
                                    setPreviewAudioPlaying(false);
                                  } else {
                                    previewAudioRef.current.playbackRate = previewSpeed;
                                    previewAudioRef.current.play();
                                    setPreviewAudioPlaying(true);
                                  }
                                }
                              }}
                              className="w-9 h-9 rounded-full bg-[#2563EB] hover:bg-blue-700 text-white flex items-center justify-center shadow-md active:scale-95 transition-all shrink-0 cursor-pointer"
                            >
                              {previewAudioPlaying ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
                            </button>

                            {/* Simulated Waveform Visualizer */}
                            <div className="flex-1 flex items-center gap-1 h-5 px-1.5 overflow-hidden">
                              {[40, 70, 30, 90, 60, 100, 45, 80, 50, 95, 35, 75, 65, 85, 40, 90, 50].map((h, i) => (
                                <div 
                                  key={i} 
                                  className={`flex-1 rounded-full transition-all duration-300 ${previewAudioPlaying ? 'bg-blue-600 animate-pulse' : 'bg-slate-300'}`}
                                  style={{ height: previewAudioPlaying ? `${h}%` : '25%' }}
                                />
                              ))}
                            </div>

                            <audio 
                              ref={previewAudioRef}
                              src={previewObjectUrl}
                              onEnded={() => setPreviewAudioPlaying(false)}
                              onPause={() => setPreviewAudioPlaying(false)}
                              onPlay={() => setPreviewAudioPlaying(true)}
                              className="hidden"
                            />
                          </div>

                          {/* Speed Adjustment Badges & Duration Summary */}
                          <div className="space-y-2 pt-2 border-t border-slate-100">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider font-noto flex items-center gap-1">
                                <Zap size={12} className="text-amber-500" />
                                <span>প্লেব্যাক গতি (Speed):</span>
                              </span>

                              <div className="flex items-center gap-1.5 bg-white px-2 py-0.5 rounded-xl border border-slate-200 shadow-2xs">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextSpeed = Math.max(0.5, Math.round((previewSpeed - 0.05) * 100) / 100);
                                    setPreviewSpeed(nextSpeed);
                                    if (previewAudioRef.current) previewAudioRef.current.playbackRate = nextSpeed;
                                  }}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center text-sm font-black cursor-pointer active:scale-95 transition-all"
                                  title="০.০৫ কমান"
                                >
                                  -
                                </button>

                                <span
                                  onClick={() => {
                                    setPreviewSpeed(1.0);
                                    if (previewAudioRef.current) previewAudioRef.current.playbackRate = 1.0;
                                  }}
                                  title="স্বাভাবিক গতিতে (১.০০x) রিসেট করতে ক্লিক করুন"
                                  className="min-w-[42px] text-center text-xs font-black font-mono text-[#1E3A8A] cursor-pointer hover:underline select-none"
                                >
                                  {previewSpeed.toFixed(2)}x
                                </span>

                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextSpeed = Math.min(2.5, Math.round((previewSpeed + 0.05) * 100) / 100);
                                    setPreviewSpeed(nextSpeed);
                                    if (previewAudioRef.current) previewAudioRef.current.playbackRate = nextSpeed;
                                  }}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center text-sm font-black cursor-pointer active:scale-95 transition-all"
                                  title="০.০৫ বাড়ান"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            {/* Live Duration Summary Cards */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="bg-blue-50/90 p-2 rounded-xl border border-blue-100 text-center space-y-0.5">
                                <span className="text-[9px] font-black text-blue-500 uppercase tracking-wider block font-noto">
                                  মূল সময়
                                </span>
                                <span className="text-xs font-black text-[#1E3A8A] font-noto">
                                  {originalDuration} সেকেন্ড
                                </span>
                              </div>
                              <div className="bg-amber-50/90 p-2 rounded-xl border border-amber-200/80 text-center space-y-0.5">
                                <span className="text-[9px] font-black text-amber-700 uppercase tracking-wider block font-noto">
                                  গতি পরিবর্তনের পর
                                </span>
                                <span className="text-xs font-black text-amber-900 font-noto">
                                  {effectiveDuration} সেকেন্ড
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Always-Visible Sticky Footer */}
            <div className="shrink-0 px-4 sm:px-6 py-3 sm:py-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-slate-100 flex flex-col gap-1.5">
              {uploadFile && !uploadName.trim() && (
                <p className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-1.5 text-center font-noto">
                  {lang === 'bn' ? 'জমা দিতে উপরে ভয়েস এর শিরোনাম লিখুন' : 'Enter a voice title above to submit'}
                </p>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    if (isRecording) stopRecording();
                    setRecordingTime(0);
                    setPreviewSpeed(1.0);
                    setPreviewAudioPlaying(false);
                    setShowUploadModal(false);
                  }}
                  className="w-1/3 py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-2xl text-xs transition-all cursor-pointer font-noto"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleVoiceUpload}
                  disabled={isUploading || !uploadName.trim() || !uploadFile}
                  className="w-2/3 py-3 bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white font-black rounded-2xl text-xs shadow-lg shadow-blue-200 flex items-center justify-center gap-2 transition-all cursor-pointer font-noto"
                >
                  {isUploading ? <Loader2 className="animate-spin" size={16} /> : <Upload size={16} />}
                  <span>{lang === 'bn' ? 'জমা দিন' : 'Upload Voice'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {editingVoice && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-md animate-in fade-in duration-300 z-[9999] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-[2.5rem] p-6 sm:p-8 shadow-bubble border border-slate-100 space-y-5 animate-in zoom-in-95 duration-300 relative">
            <button 
              onClick={() => setEditingVoice(null)} 
              className="absolute top-6 right-6 w-9 h-9 bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            >
              <X size={18} />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-11 h-11 bg-blue-50 text-[#2563EB] rounded-2xl flex items-center justify-center border border-blue-100">
                <Edit2 size={20} />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-800 font-noto">
                  {lang === 'bn' ? 'ভয়েস বার্তার নাম পরিবর্তন' : 'Edit Voice Title'}
                </h3>
                <p className="text-xs font-bold text-slate-400 font-noto">
                  {lang === 'bn' ? 'নতুন শিরোনাম দিয়ে সেভ করুন' : 'Enter new title and save'}
                </p>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest px-1 mb-1.5 block font-noto">
                {lang === 'bn' ? 'ভয়েস এর শিরোনাম / নাম' : 'Voice Title'}
              </label>
              <input 
                type="text" 
                value={editingVoice.title}
                onChange={(e) => setEditingVoice({ ...editingVoice, title: e.target.value })}
                className="w-full h-12 px-4 rounded-2xl bg-slate-50 border border-slate-200 font-bold text-sm text-slate-800 focus:outline-none focus:border-blue-500 transition-all font-noto"
              />
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingVoice(null)}
                className="w-1/3 py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-2xl text-xs transition-all cursor-pointer font-noto"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleUpdateVoiceTitle}
                disabled={isUpdatingTitle || !editingVoice.title.trim()}
                className="w-2/3 py-3 bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white font-black rounded-2xl text-xs shadow-lg shadow-blue-200 flex items-center justify-center gap-2 transition-all cursor-pointer font-noto"
              >
                {isUpdatingTitle ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
                <span>{lang === 'bn' ? 'সেভ করুন' : 'Save Title'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default VoiceBroadcast;
