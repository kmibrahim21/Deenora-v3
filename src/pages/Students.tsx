
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Plus, Search, CheckCircle2, MessageSquare, X, BookOpen, ChevronDown, Check, PhoneCall, Smartphone, Loader2, ListChecks, ListOrdered, MessageCircle, Phone, AlertCircle, AlertTriangle, Zap, UserX, Mic, Hash, Sparkles, Trash2, Eye, RefreshCw, Settings2, Users, Fingerprint, UserCheck, ArrowRightLeft } from 'lucide-react';
import { supabase, offlineApi, smsApi, getAuthHeaders } from 'supabase';
import { Class, Student, Language, Institution, AdmissionInquiry } from 'types';
import { t } from 'translations';
import { useOfflineStatus } from 'hooks/useOffline';
import { CacheService } from 'services/cacheService';
import { openWhatsAppChooser } from '../utils/whatsapp';
import { requestManager, CACHE_TTLS } from 'services/RequestManager';
import { extractStudentExtraFields, packStudentNotesWithExtra } from 'utils/studentExtraFields';
import { filterAndRankStudents } from 'utils/studentSearch';
import { isValidUUID } from 'utils/validation';
import { useVoiceCall } from '../context/CallContext';
import { BranchStudentTransferModal, TransferBranchOption } from '../components/branch/BranchStudentTransferModal';
import { parseRegPattern, formatAutoRegPattern, saveInstitutionAutoRegConfig } from '../utils/autoRegHelper';
import {
  fetchBatchStudentIdsWithExtras,
  fetchExtraBatchesByStudentIds,
  formatMoney,
  formatShortCoachingDate,
  getCoachingAlertState,
  isCoachingInstitution,
} from '../utils/coachingHelper';
import { AdmissionInquiryManager } from '../components/coaching/AdmissionInquiryManager';
import { fetchStudentsForAcademicYear } from '../utils/historicalYearStudents';
import { fetchBranchesCached } from '../utils/branchCache';

interface StudentsProps {
  selectedClass: Class;
  onStudentClick: (student: Student) => void;
  onAddClick: () => void;
  onBack: () => void;
  lang: Language;
  dataVersion: number;
  triggerRefresh: () => void;
  canAdd?: boolean;
  canSendSMS?: boolean;
  canUseVoice?: boolean;
  institutionId?: string;
  madrasah?: Institution | null;
  profile?: any;
  onNavigateToWallet?: () => void;
  onNavigateToVoiceBroadcast?: (ids: string[]) => void;
  onConvertInquiry?: (inquiry: AdmissionInquiry) => void;
  selectedYear?: any;
  activeYear?: any;
  readOnly?: boolean;
}

const PAGE_SIZE = 50;

const Students: React.FC<StudentsProps> = ({ selectedClass, onStudentClick, onAddClick, onBack, lang, dataVersion, triggerRefresh, canAdd, canSendSMS, canUseVoice, institutionId, madrasah, profile, onNavigateToWallet, onNavigateToVoiceBroadcast, onConvertInquiry, selectedYear, activeYear, readOnly = false }) => {
  const effectiveInstitutionId = institutionId || madrasah?.id;
  const isStudentsReadOnly = !canAdd && !readOnly && profile?.role === 'teacher' && Boolean(profile?.permissions?.can_view_students_only);
  const [showInquiriesView, setShowInquiriesView] = useState(false);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [sessionFilter, setSessionFilter] = useState<'all' | 'current' | 'advance'>('all');
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<any>(null);
  const isOnline = useOfflineStatus();
  const [sending, setSending] = useState(false);
  const isSendingRef = useRef(false);
  const [statusModal, setStatusModal] = useState<{ show: boolean; type: 'success' | 'error' | 'balance'; title: string; message: string }>({ show: false, type: 'success', title: '', message: '' });
  const { startCall } = useVoiceCall();
  const [academicYears, setAcademicYears] = useState<any[]>([]);
  const [allClassesMap, setAllClassesMap] = useState<Record<string, string>>({});
  const [extraBatchStudentIds, setExtraBatchStudentIds] = useState<Set<string>>(new Set());
  const [studentExtraBatchesMap, setStudentExtraBatchesMap] = useState<Record<string, string[]>>({});
  const [childBranches, setChildBranches] = useState<TransferBranchOption[]>([]);
  const [showBranchTransferModal, setShowBranchTransferModal] = useState(false);

  const parsedMadrasahConfig = useMemo(() => {
    let cfg = madrasah?.config_json as any;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { cfg = {}; }
    }
    return cfg && typeof cfg === 'object' ? cfg : {};
  }, [madrasah?.config_json]);

  // Roll Serial Manager Modal States
  const [showRollReorderModal, setShowRollReorderModal] = useState(false);
  const [isReorderingRolls, setIsReorderingRolls] = useState(false);
  const [isSavingAutoRollToggle, setIsSavingAutoRollToggle] = useState(false);
  const [autoRollReorderOnDelete, setAutoRollReorderOnDelete] = useState<boolean>(
    () => parsedMadrasahConfig?.auto_roll_reorder_on_delete === true
  );

  useEffect(() => {
    setAutoRollReorderOnDelete(parsedMadrasahConfig?.auto_roll_reorder_on_delete === true);
  }, [parsedMadrasahConfig?.auto_roll_reorder_on_delete]);

  const isMainAccountAdmin = useMemo(() => {
    if (!effectiveInstitutionId || readOnly) return false;
    if (parsedMadrasahConfig?.parent_institution_id) return false;
    const roleLower = String(profile?.role || '').toLowerCase();
    return roleLower === 'madrasah_admin' || roleLower === 'super_admin' || roleLower === 'manager';
  }, [effectiveInstitutionId, readOnly, parsedMadrasahConfig, profile?.role]);

  const fetchChildBranches = useCallback(async () => {
    if (!isMainAccountAdmin || !effectiveInstitutionId || !isOnline) {
      setChildBranches([]);
      return;
    }
    try {
      const data = await fetchBranchesCached(effectiveInstitutionId);
      if (!data) return;
      const activeChildren: TransferBranchOption[] = (data.branches || [])
        .filter((b: any) => !b.isMain && b.status !== 'suspended' && b.is_active !== false)
        .map((b: any) => ({
          id: b.id,
          name: b.name,
          studentCount: Number(b.studentCount || 0),
          status: b.status,
          is_active: b.is_active
        }));
      setChildBranches(activeChildren);
    } catch (err) {
      console.warn('Could not load child branches for student transfer:', err);
    }
  }, [isMainAccountAdmin, effectiveInstitutionId, isOnline]);

  useEffect(() => {
    fetchChildBranches();
  }, [fetchChildBranches]);

  useEffect(() => {
    if (effectiveInstitutionId) {
      supabase.from('academic_years')
        .select('id, year_name, status')
        .eq('institution_id', effectiveInstitutionId)
        .then(({ data }) => {
          if (data) setAcademicYears(data);
        });
      requestManager.cachedFetch(
        'classes',
        (q) => q.select('id, class_name').eq('institution_id', effectiveInstitutionId),
        `classes_map:${effectiveInstitutionId}`,
        30 * 60 * 1000
      ).then(({ data }) => {
        if (data) {
          const map: Record<string, string> = {};
          data.forEach((c: any) => {
            if (c.id) map[c.id] = c.class_name;
          });
          setAllClassesMap(map);
        }
      });
    }
  }, [effectiveInstitutionId]);


  // Registration Number & Biometric ID Generator States
  const [showRegNoModal, setShowRegNoModal] = useState(false);
  const [genTargetField, setGenTargetField] = useState<'reg_no' | 'biometric_id'>('reg_no');
  const [regTab, setRegTab] = useState<'generate' | 'clear'>('generate');
  const [regPatternInput, setRegPatternInput] = useState('Abc001');
  const [bioPatternInput, setBioPatternInput] = useState('101');
  const [regScope, setRegScope] = useState<'all' | 'current'>('all');
  const [regOverwriteMode, setRegOverwriteMode] = useState<'unassigned' | 'all'>('unassigned');
  const [regFormatMode, setRegFormatMode] = useState<'class_serial' | 'sequential'>(() =>
    parsedMadrasahConfig?.auto_reg_config?.formatMode === 'sequential' ? 'sequential' : 'class_serial'
  );
  const [isProcessingRegNo, setIsProcessingRegNo] = useState(false);
  const [isSavingAutoRegConfig, setIsSavingAutoRegConfig] = useState(false);
  const [autoAssignNewStudentReg, setAutoAssignNewStudentReg] = useState<boolean>(() =>
    Boolean(parsedMadrasahConfig?.auto_reg_config?.enabled)
  );
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [classListForReg, setClassListForReg] = useState<any[]>([]);

  useEffect(() => {
    const cfg = parsedMadrasahConfig?.auto_reg_config;
    if (cfg && typeof cfg === 'object') {
      setAutoAssignNewStudentReg(Boolean(cfg.enabled));
      setRegFormatMode(cfg.formatMode === 'sequential' ? 'sequential' : 'class_serial');
      if (cfg.startNumber !== undefined || cfg.prefix !== undefined) {
        setRegPatternInput(formatAutoRegPattern(cfg));
      }
    }
  }, [parsedMadrasahConfig?.auto_reg_config]);

  // Parse pattern for Registration No (e.g. DN-5001 -> prefix: DN-, startNumber: 5001, paddingLength: 4)
  const parsedRegPattern = useMemo(() => {
    const parsed = parseRegPattern(regPatternInput);
    return {
      prefix: parsed.prefix,
      startNumber: parsed.startNumber,
      digits: String(parsed.startNumber).padStart(parsed.paddingLength, '0'),
      paddingLength: parsed.paddingLength
    };
  }, [regPatternInput]);

  // Parse pattern for Biometric ID (strictly numeric e.g. 101 -> startNum: 101, paddingLength: 2 for roll)
  const parsedBioPattern = useMemo(() => {
    const raw = String(bioPatternInput || '').replace(/[^0-9]/g, '');
    const startNum = parseInt(raw, 10) || 101;
    return { startNum, paddingLength: 2 };
  }, [bioPatternInput]);

  // Helper to handle strictly numeric biometric pattern change
  const handleBioPatternChange = (val: string) => {
    const bn = ['০','১','২','৩','৪','৫','৬','৭','৮','৯'];
    const en = String(val || '').replace(/[০-৯]/g, d => String(bn.indexOf(d))).replace(/[^0-9]/g, '');
    setBioPatternInput(en);
  };

  // Fetch all classes for sorting serials
  const fetchAllClassesForReg = useCallback(async () => {
    if (!effectiveInstitutionId) return;
    try {
      const { data } = await supabase
        .from('classes')
        .select('id, class_name, sort_order')
        .eq('institution_id', effectiveInstitutionId)
        .order('sort_order', { ascending: true });
      if (data) setClassListForReg(data);
    } catch (err) {
      console.error('Error fetching classes:', err);
    }
  }, [effectiveInstitutionId]);

  useEffect(() => {
    if (showRegNoModal) {
      fetchAllClassesForReg();
    }
  }, [showRegNoModal, fetchAllClassesForReg]);

  // Sample Live Preview Calculation
  const regNoPreviewList = useMemo(() => {
    const sampleClasses = regScope === 'current'
      ? [{ ...selectedClass, serial: 1 }]
      : classListForReg.length > 0 
        ? classListForReg.map((c, idx) => ({ ...c, serial: idx + 1 }))
        : [
            { id: '1', class_name: 'প্লে (Play)', serial: 1 },
            { id: '2', class_name: 'নার্সারি (Nursery)', serial: 2 },
            { id: '3', class_name: '১ম শ্রেণি (Class 1)', serial: 3 }
          ];

    const previewItems: Array<{ class_name: string; roll: number; reg_no: string }> = [];
    let globalSeq = genTargetField === 'biometric_id' ? parsedBioPattern.startNum : parsedRegPattern.startNumber;

    sampleClasses.slice(0, 4).forEach((cls) => {
      [1, 2].forEach((roll) => {
        let generated = '';
        if (genTargetField === 'biometric_id') {
          if (regFormatMode === 'class_serial') {
            generated = `${cls.serial}${String(roll).padStart(parsedBioPattern.paddingLength, '0')}`;
          } else {
            generated = String(globalSeq);
            globalSeq++;
          }
        } else {
          if (regFormatMode === 'class_serial') {
            generated = `${parsedRegPattern.prefix}${cls.serial}${String(roll).padStart(parsedRegPattern.paddingLength, '0')}`;
          } else {
            generated = `${parsedRegPattern.prefix}${String(globalSeq).padStart(parsedRegPattern.paddingLength, '0')}`;
            globalSeq++;
          }
        }
        previewItems.push({
          class_name: cls.class_name,
          roll,
          reg_no: generated
        });
      });
    });

    return previewItems;
  }, [regScope, selectedClass, classListForReg, regFormatMode, parsedRegPattern, genTargetField, parsedBioPattern]);

  // Save only Auto-Increment Reg No settings to institutions.config_json
  const handleSaveAutoRegConfigOnly = async (
    nextEnabled?: boolean,
    nextFormatMode?: 'class_serial' | 'sequential',
    silent = false
  ) => {
    if (!effectiveInstitutionId) return;
    const enabledVal = nextEnabled !== undefined ? nextEnabled : autoAssignNewStudentReg;
    const formatModeVal = nextFormatMode || regFormatMode;
    setIsSavingAutoRegConfig(true);
    try {
      await saveInstitutionAutoRegConfig(effectiveInstitutionId, madrasah?.config_json, {
        enabled: enabledVal,
        prefix: parsedRegPattern.prefix,
        startNumber: parsedRegPattern.startNumber,
        paddingLength: parsedRegPattern.paddingLength,
        formatMode: formatModeVal,
      });
      triggerRefresh();
      if (!silent) {
        setStatusModal({
          show: true,
          type: 'success',
          title: lang === 'bn' ? 'সেটিংস সংরক্ষিত' : 'Settings Saved',
          message: lang === 'bn'
            ? `নতুন শিক্ষার্থীর জন্য অটো রেজিস্ট্রেশন নম্বর ${enabledVal ? 'চালু' : 'বন্ধ'} করা হয়েছে (প্যাটার্ন: ${formatAutoRegPattern(parsedRegPattern)})।`
            : `Auto registration numbering ${enabledVal ? 'enabled' : 'disabled'} (${formatAutoRegPattern(parsedRegPattern)}).`
        });
      }
    } catch (err: any) {
      if (!silent) {
        setStatusModal({
          show: true,
          type: 'error',
          title: lang === 'bn' ? 'ব্যর্থ!' : 'Failed!',
          message: err?.message || 'Failed to save auto registration config.'
        });
      }
    } finally {
      setIsSavingAutoRegConfig(false);
    }
  };

  const handleRegFormatModeChange = (nextMode: 'class_serial' | 'sequential') => {
    setRegFormatMode(nextMode);
    if (genTargetField === 'reg_no' && autoAssignNewStudentReg && effectiveInstitutionId) {
      handleSaveAutoRegConfigOnly(true, nextMode, true);
    }
  };

  // Bulk Generate Execution (Registration No or Numeric Biometric ID)
  const handleBulkGenerateRegNo = async () => {
    if (!effectiveInstitutionId) return;
    setIsProcessingRegNo(true);
    try {
      let targetClasses = classListForReg;
      if (targetClasses.length === 0) {
        const { data: clsData } = await supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', effectiveInstitutionId)
          .order('sort_order', { ascending: true });
        targetClasses = clsData || [];
      }

      if (regScope === 'current') {
        targetClasses = targetClasses.filter(c => c.id === selectedClass.id);
        if (targetClasses.length === 0) targetClasses = [selectedClass];
      }

      const classSerialMap = new Map<string, number>();
      targetClasses.forEach((c, idx) => {
        classSerialMap.set(c.id, idx + 1);
      });

      const classIds = targetClasses.map(c => c.id);
      const { data: targetStudents, error: fetchErr } = await supabase
        .from('students')
        .select('id, class_id, roll, student_name, registration_number, biometric_id, notes')
        .eq('institution_id', effectiveInstitutionId)
        .in('class_id', classIds)
        .order('roll', { ascending: true });

      if (fetchErr) throw fetchErr;

      if (!targetStudents || targetStudents.length === 0) {
        setStatusModal({
          show: true,
          type: 'error',
          title: 'কোনো শিক্ষার্থী পাওয়া যায়নি',
          message: 'নির্বাচিত ক্লাসে কোনো শিক্ষার্থী পাওয়া যায়নি।'
        });
        setIsProcessingRegNo(false);
        return;
      }

      const studentsByClass = new Map<string, any[]>();
      targetStudents.forEach(s => {
        if (!studentsByClass.has(s.class_id)) {
          studentsByClass.set(s.class_id, []);
        }
        studentsByClass.get(s.class_id)!.push(s);
      });

      const updates: Array<{ id: string; payload: Record<string, any> }> = [];
      let globalSeqCounter = genTargetField === 'biometric_id' ? parsedBioPattern.startNum : parsedRegPattern.startNumber;

      targetClasses.forEach(cls => {
        const cSerial = classSerialMap.get(cls.id) || 1;
        const clsStudents = studentsByClass.get(cls.id) || [];
        clsStudents.sort((a, b) => (Number(a.roll) || 9999) - (Number(b.roll) || 9999));

        clsStudents.forEach((st, sIndex) => {
          // If only assigning unassigned students
          if (regOverwriteMode === 'unassigned') {
            if (genTargetField === 'biometric_id' && (st.biometric_id || (st.notes && st.notes.includes('"biometric_id"')))) {
              return;
            }
            if (genTargetField === 'reg_no' && st.registration_number) {
              return;
            }
          }

          const rollNum = st.roll || (sIndex + 1);
          if (genTargetField === 'biometric_id') {
            let bioVal = 0;
            if (regFormatMode === 'class_serial') {
              bioVal = parseInt(`${cSerial}${String(rollNum).padStart(parsedBioPattern.paddingLength, '0')}`, 10);
            } else {
              bioVal = globalSeqCounter;
              globalSeqCounter++;
            }
            updates.push({
              id: st.id,
              payload: {
                biometric_id: bioVal,
                notes: packStudentNotesWithExtra(st.notes || '', { biometric_id: String(bioVal) })
              }
            });
          } else {
            let regStr = '';
            if (regFormatMode === 'class_serial') {
              regStr = `${parsedRegPattern.prefix}${cSerial}${String(rollNum).padStart(parsedRegPattern.paddingLength, '0')}`;
            } else {
              regStr = `${parsedRegPattern.prefix}${String(globalSeqCounter).padStart(parsedRegPattern.paddingLength, '0')}`;
              globalSeqCounter++;
            }
            updates.push({
              id: st.id,
              payload: {
                registration_number: regStr
              }
            });
          }
        });
      });

      if (genTargetField === 'reg_no') {
        await saveInstitutionAutoRegConfig(effectiveInstitutionId, madrasah?.config_json, {
          enabled: autoAssignNewStudentReg,
          prefix: parsedRegPattern.prefix,
          startNumber: parsedRegPattern.startNumber,
          paddingLength: parsedRegPattern.paddingLength,
          formatMode: regFormatMode,
        });
      }

      if (updates.length === 0) {
        if (genTargetField === 'reg_no') {
          triggerRefresh();
          setShowRegNoModal(false);
        }
        setStatusModal({
          show: true,
          type: 'success',
          title: lang === 'bn' ? (genTargetField === 'reg_no' ? 'সেটিংস সংরক্ষিত' : 'তথ্য অপরিবর্তিত') : (genTargetField === 'reg_no' ? 'Settings Saved' : 'No Changes'),
          message: lang === 'bn'
            ? (genTargetField === 'reg_no'
                ? 'সকল শিক্ষার্থীর ইতিমধ্যেই আইডি নির্ধারিত রয়েছে; তবে অটো-রেজিস্ট্রেশন সেটিংস সফলভাবে সংরক্ষণ করা হয়েছে।'
                : 'সকল শিক্ষার্থীর ইতিমধ্যেই আইডি নির্ধারিত রয়েছে (Unassigned অন ছিল)।')
            : (genTargetField === 'reg_no'
                ? 'All selected students already have an ID assigned. Auto-registration settings were saved.'
                : 'All selected students already have an ID assigned.')
        });
        setIsProcessingRegNo(false);
        return;
      }

      for (let i = 0; i < updates.length; i += 50) {
        const chunk = updates.slice(i, i + 50);
        const results = await Promise.all(
          chunk.map(u =>
            supabase
              .from('students')
              .update(u.payload)
              .eq('id', u.id)
              .eq('institution_id', effectiveInstitutionId)
          )
        );
        const firstErr = results.find(r => r.error)?.error;
        if (firstErr) throw firstErr;
      }

      requestManager.invalidatePattern(`students:${effectiveInstitutionId}`);
      triggerRefresh();
      setShowRegNoModal(false);

      const fieldLabel = genTargetField === 'biometric_id'
        ? (lang === 'bn' ? 'বায়োমেট্রিক আইডি' : 'Biometric ID')
        : (lang === 'bn' ? 'রেজিষ্ট্রেশন নম্বর' : 'Registration No');

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল!' : 'Success!',
        message: lang === 'bn' 
          ? `মোট ${updates.length} জন শিক্ষার্থীর ${fieldLabel} সফলভাবে জেনারেট করা হয়েছে।`
          : `Successfully generated ${fieldLabel} for ${updates.length} students.`
      });
    } catch (err: any) {
      console.error('Generation error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ!' : 'Failed!',
        message: err.message || 'Failed to generate IDs.'
      });
    } finally {
      setIsProcessingRegNo(false);
    }
  };

  // Bulk Clear Execution
  const handleBulkClearRegNo = async () => {
    if (!effectiveInstitutionId) return;
    setIsProcessingRegNo(true);
    try {
      let query = supabase.from('students').select('id, notes').eq('institution_id', effectiveInstitutionId);
      if (regScope === 'current') {
        query = query.eq('class_id', selectedClass.id);
      }

      const { data: targetStudents, error: fetchErr } = await query;
      if (fetchErr) throw fetchErr;

      if (!targetStudents || targetStudents.length === 0) {
        setStatusModal({
          show: true,
          type: 'error',
          title: 'কোনো শিক্ষার্থী পাওয়া যায়নি',
          message: 'রিসেট করার মতো কোনো শিক্ষার্থী পাওয়া যায়নি।'
        });
        setIsProcessingRegNo(false);
        setShowClearConfirm(false);
        return;
      }

      const updates = targetStudents.map(s => {
        if (genTargetField === 'biometric_id') {
          return {
            id: s.id,
            payload: {
              biometric_id: null,
              notes: packStudentNotesWithExtra(s.notes || '', { biometric_id: '' })
            }
          };
        }
        return {
          id: s.id,
          payload: {
            registration_number: null
          }
        };
      });

      for (let i = 0; i < updates.length; i += 50) {
        const chunk = updates.slice(i, i + 50);
        const results = await Promise.all(
          chunk.map(u =>
            supabase
              .from('students')
              .update(u.payload)
              .eq('id', u.id)
              .eq('institution_id', effectiveInstitutionId)
          )
        );
        const firstErr = results.find(r => r.error)?.error;
        if (firstErr) throw firstErr;
      }

      requestManager.invalidatePattern(`students:${effectiveInstitutionId}`);
      triggerRefresh();
      setShowClearConfirm(false);
      setShowRegNoModal(false);

      const fieldLabel = genTargetField === 'biometric_id'
        ? (lang === 'bn' ? 'বায়োমেট্রিক আইডি' : 'Biometric ID')
        : (lang === 'bn' ? 'রেজিষ্ট্রেশন নম্বর' : 'Registration No');

      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'রিসেট সফল!' : 'Reset Successful!',
        message: lang === 'bn' 
          ? `মোট ${updates.length} জন শিক্ষার্থীর ${fieldLabel} ডিলিট/রিসেট করা হয়েছে।`
          : `Successfully cleared ${fieldLabel} for ${updates.length} students.`
      });
    } catch (err: any) {
      console.error('Clear error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ব্যর্থ!' : 'Failed!',
        message: err.message || 'Failed to clear IDs.'
      });
    } finally {
      setIsProcessingRegNo(false);
    }
  };

  const isLiveChatEnabled = useMemo(() => {
    if (madrasah?.is_super_admin) return true;
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const configModules = config?.modules || {};
    return configModules.live_chat === true || (madrasah as any)?.live_chat === true || (config as any)?.live_chat === true;
  }, [madrasah]);

  const handleVoiceCall = useCallback((student: Student) => {
    if (!isLiveChatEnabled) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'লাইভ চ্যাট পারমিশন প্রয়োজন' : 'Permission Required',
        message: lang === 'bn' ? 'আপনার মাদ্রাসার জন্য লাইভ চ্যাট ও ভয়েস কল ফিচারটি সক্রিয় নয়।' : 'Live Chat and Voice Call feature is not enabled for your institution.'
      });
      return;
    }
    startCall(
      {
        id: student.id,
        name: student.student_name,
        roll: student.roll,
        photo_url: student.photo_url,
        class_name: selectedClass?.class_name || student.classes?.class_name,
        guardian_name: student.guardian_name,
        guardian_phone: student.guardian_phone,
      },
      {
        id: profile?.id || madrasah?.id || 'admin',
        name: profile?.full_name || profile?.name || madrasah?.name || 'মাদ্রাসা কর্তৃপক্ষ',
        role: profile?.role || 'teacher',
      },
      effectiveInstitutionId || madrasah?.id
    );
  }, [startCall, selectedClass, madrasah, profile, effectiveInstitutionId, isLiveChatEnabled, lang]);

  // Fetch Templates (Cached)
  const fetchTemplates = useCallback(async () => {
    if (!effectiveInstitutionId) return;
    const { data } = await requestManager.cachedFetch(
      'sms_templates', 
      (q) => q.select('id, title, body').eq('institution_id', effectiveInstitutionId),
      `templates:${effectiveInstitutionId}`
    );
    if (data) setTemplates(data);
  }, [effectiveInstitutionId]);

  // Paginated Fetching
  const activeYearId = useMemo(() => {
    if (selectedYear?.id) return selectedYear.id;
    if (activeYear?.id) return activeYear.id;
    if (!madrasah?.config_json) return null;
    let config = madrasah.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const yearId = config?.active_academic_year_id;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(yearId) ? yearId : null;
  }, [selectedYear, activeYear, madrasah]);

  const fetchStudents = useCallback(async (reset = false) => {
    if (!effectiveInstitutionId) return;
    if (reset) { setLoading(true); setPage(0); } else { setLoadingMore(true); }

    const currentPage = reset ? 0 : page;
    const from = currentPage * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    try {
      // 1. Prepare fields
      const extraFieldsStr = 'gender, nationality, religion, father_name, father_occupation, mother_occupation, guardian_relation, permanent_address, previous_institution, previous_class, ';
      const coachingFieldsStr = isCoachingInstitution(madrasah) ? 'admission_date, course_end_date, billing_mode, course_fee_total, course_fee_paid, next_due_date, ' : '';
      const baseFields = `id, institution_id, student_name, name_en, guardian_phone, guardian_phone_2, roll, guardian_name, mother_name, registration_number, class_id, sub_class_id, admission_number, date_of_birth, blood_group, address, academic_year_id, section, is_active, photo_url, notes, ${coachingFieldsStr}${(window as any)._hasExtraCols !== false ? extraFieldsStr : ''}classes(class_name)`;
      let selectFields = (window as any)._hasMotherName === false ? baseFields.replace('mother_name, ', '') : baseFields;
      if ((window as any)._hasSubClassId === false) selectFields = selectFields.replace('sub_class_id, ', '');
      if ((window as any)._hasSection === false) selectFields = selectFields.replace('section, ', '');
      if ((window as any)._hasIsActive === false) selectFields = selectFields.replace('is_active, ', '');
      if ((window as any)._hasNameEn === false) selectFields = selectFields.replace('name_en, ', '');

      const targetYearId = selectedYear?.id || activeYearId || activeYear?.id;
      const isArchivedSelectedYear = Boolean(
        selectedYear?.id &&
        isValidUUID(selectedYear.id) &&
        (selectedYear.status === 'archived' ||
          (activeYear?.id && selectedYear.id !== activeYear.id && selectedYear.status !== 'active' && selectedYear.status !== 'upcoming'))
      );

      if (isArchivedSelectedYear && selectedYear) {
        const reconstructed = await fetchStudentsForAcademicYear({
          institutionId: effectiveInstitutionId,
          targetYear: selectedYear,
          isArchivedYear: true,
          classes: Object.entries(allClassesMap).map(([id, class_name]) => ({ id, class_name } as Class)),
          selectFields,
          classId: selectedClass.id,
          includeInactive: showInactive,
        });

        const formattedArchived = reconstructed
          .map((s: any) => {
            const extra = extractStudentExtraFields(s);
            return {
              ...s,
              ...extra,
              classes: Array.isArray(s.classes) ? s.classes[0] : s.classes,
            };
          }) as Student[];

        const filteredArchived = searchQuery.trim()
          ? filterAndRankStudents(formattedArchived, searchQuery)
          : formattedArchived;

        setStudents(filteredArchived);
        setHasMore(false);
        setPage(1);
        setExtraBatchStudentIds(new Set());
        setStudentExtraBatchesMap({});
        return;
      }

      const hasSearch = Boolean(searchQuery.trim());
      const queryFrom = hasSearch ? 0 : from;
      const queryTo = hasSearch ? 499 : to;

      const applyFilters = (q: any, filterCol: 'class_id' | 'sub_class_id', rFrom: number, rTo: number) => {
        let query = q.select(selectFields)
          .eq('institution_id', effectiveInstitutionId)
          .eq(filterCol, selectedClass.id)
          .order('roll', { ascending: true, nullsFirst: false })
          .order('id', { ascending: true })
          .range(rFrom, rTo);

        const advanceYears = academicYears.filter(y => y.id !== activeYearId && y.status !== 'archived');
        const advanceIds = advanceYears.map(y => y.id).filter(isValidUUID);

        if (selectedYear?.id && isValidUUID(selectedYear.id) && selectedYear.status !== 'active') {
          query = query.eq('academic_year_id', selectedYear.id);
        } else if (sessionFilter === 'current' && activeYearId) {
          query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
        } else if (sessionFilter === 'advance') {
          if (advanceIds.length > 0) {
            query = query.in('academic_year_id', advanceIds);
          } else if (activeYearId) {
            query = query.neq('academic_year_id', activeYearId);
          }
        } else if (activeYearId && isValidUUID(activeYearId)) {
          if (advanceIds.length > 0) {
            query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null,academic_year_id.in.(${advanceIds.map(id => `"${id}"`).join(',')})`);
          } else {
            query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
          }
        }

        if (!showInactive && (window as any)._hasIsActive !== false) {
          query = query.eq('is_active', true);
        }

        return query;
      };

      // 2. Fetch main class students + parallel sub-class students
      const cacheKey = hasSearch
        ? `v10_students:${selectedClass.id}:search_pool:${showInactive}:${sessionFilter}:${targetYearId || 'default'}`
        : `v10_students:${selectedClass.id}:p${currentPage}:all:${showInactive}:${sessionFilter}:${targetYearId || 'default'}`;

      const subCacheKey = `v10_sub_students:${selectedClass.id}:${showInactive}:${sessionFilter}:${targetYearId || 'default'}`;
      const shouldFetchSubClass = (reset || hasSearch) && (window as any)._hasSubClassId !== false;

      const [mainRes, subRes] = await Promise.all([
        requestManager.cachedFetch(
          'students',
          (q) => applyFilters(q, 'class_id', queryFrom, queryTo),
          cacheKey,
          CACHE_TTLS.LONG
        ),
        shouldFetchSubClass
          ? requestManager.cachedFetch(
              'students',
              (q) => applyFilters(q, 'sub_class_id', 0, 999),
              subCacheKey,
              CACHE_TTLS.LONG
            ).catch((e) => ({ data: null, error: e }))
          : Promise.resolve({ data: null, error: null })
      ]);

      const { data, error } = mainRes;
      
      if (error && isOnline) {
        // Handle missing sub_class_id column
        if ((window as any)._hasSubClassId === undefined && (error.code === 'PGRST204' || error.message?.includes('sub_class_id'))) {
          (window as any)._hasSubClassId = false;
          return fetchStudents(reset);
        }
        // Handle missing extra columns
        if ((window as any)._hasExtraCols === undefined && (error.code === 'PGRST204' || error.message?.includes('gender') || error.message?.includes('father_name') || error.message?.includes('does not exist'))) {
          (window as any)._hasExtraCols = false;
          return fetchStudents(reset);
        }
        // Handle missing mother_name column
        if ((window as any)._hasMotherName === undefined && (error.code === 'PGRST204' || error.message?.includes('mother_name'))) {
          (window as any)._hasMotherName = false;
          return fetchStudents(reset);
        }
        // Handle missing section column
        if ((window as any)._hasSection === undefined && (error.code === 'PGRST204' || error.message?.includes('section'))) {
          (window as any)._hasSection = false;
          return fetchStudents(reset);
        }
        // Handle missing name_en column
        if ((window as any)._hasNameEn === undefined && (error.code === 'PGRST204' || error.message?.includes('name_en'))) {
          (window as any)._hasNameEn = false;
          return fetchStudents(reset);
        }
        // Handle missing is_active column
        if ((window as any)._hasIsActive === undefined && (error.code === 'PGRST204' || error.message?.includes('is_active'))) {
          (window as any)._hasIsActive = false;
          return fetchStudents(reset);
        }
        throw error;
      }

      if (subRes?.error && (subRes.error.code === 'PGRST204' || subRes.error.message?.includes('sub_class_id'))) {
        (window as any)._hasSubClassId = false;
      } else if ((window as any)._hasSubClassId === undefined) {
        (window as any)._hasSubClassId = true;
      }
      if ((window as any)._hasMotherName === undefined) {
        (window as any)._hasMotherName = true;
      }
      if ((window as any)._hasSection === undefined) {
        (window as any)._hasSection = true;
      }
      if ((window as any)._hasNameEn === undefined) {
        (window as any)._hasNameEn = true;
      }
      if ((window as any)._hasIsActive === undefined) {
        (window as any)._hasIsActive = true;
      }
      if ((window as any)._hasExtraCols === undefined) {
        (window as any)._hasExtraCols = true;
      }

      if (data || subRes?.data) {
        const formatRows = (rows: any[]) =>
          rows.map(s => {
            const extra = extractStudentExtraFields(s);
            return {
              ...s,
              ...extra,
              classes: Array.isArray(s.classes) ? s.classes[0] : s.classes
            };
          }) as Student[];

        const mainFormatted = formatRows((data as any[]) || []);
        const subFormatted = (!subRes?.error && Array.isArray(subRes?.data)) ? formatRows(subRes.data as any[]) : [];

        let extraFormatted: Student[] = [];
        const isCoachingNow = isCoachingInstitution(madrasah);
        if (isCoachingNow && isOnline && (reset || hasSearch) && selectedClass?.id) {
          try {
            const extraIds = await fetchBatchStudentIdsWithExtras(effectiveInstitutionId, selectedClass.id);
            const existingSet = new Set<string>([
              ...mainFormatted.map(s => s.id),
              ...subFormatted.map(s => s.id),
            ]);
            const missingExtraIds = extraIds.filter(id => !existingSet.has(id));
            const nextExtraIdSet = new Set<string>();
            if (missingExtraIds.length > 0) {
              let extraQuery = supabase
                .from('students')
                .select(selectFields)
                .eq('institution_id', effectiveInstitutionId)
                .in('id', missingExtraIds);
              if (!showInactive && (window as any)._hasIsActive !== false) {
                extraQuery = extraQuery.eq('is_active', true);
              }
              const { data: extraRows } = await extraQuery;
              if (Array.isArray(extraRows)) {
                extraFormatted = formatRows(extraRows as any[]);
                extraFormatted.forEach(s => {
                  if (s.class_id !== selectedClass.id) nextExtraIdSet.add(s.id);
                });
              }
            }
            setExtraBatchStudentIds(nextExtraIdSet);
          } catch (extraErr) {
            console.warn('[Coaching] Extra batch load warning:', extraErr);
            setExtraBatchStudentIds(new Set());
          }
        } else if (!isCoachingNow && reset) {
          setExtraBatchStudentIds(new Set());
        }

        const mergeAndSort = (listA: Student[], listB: Student[]) => {
          const map = new Map<string, Student>();
          listA.forEach(s => map.set(s.id, s));
          listB.forEach(s => {
            if (!map.has(s.id)) map.set(s.id, s);
          });
          const merged = Array.from(map.values());
          merged.sort((a, b) => {
            const rollA = a.roll != null ? Number(a.roll) : 999999;
            const rollB = b.roll != null ? Number(b.roll) : 999999;
            return rollA - rollB;
          });
          return merged;
        };

        const combinedSecondary = [...subFormatted, ...extraFormatted];
        let finalDisplayed: Student[] = [];

        if (hasSearch) {
          const mergedAll = mergeAndSort(mainFormatted, combinedSecondary);
          const matched = filterAndRankStudents(mergedAll, searchQuery);
          finalDisplayed = matched;
          setStudents(matched);
          setHasMore(false);
          setPage(1);
        } else {
          if (reset) {
            const merged = mergeAndSort(mainFormatted, combinedSecondary);
            finalDisplayed = merged;
            setStudents(merged);
          } else {
            setStudents(prev => mergeAndSort(prev, mainFormatted));
            finalDisplayed = mainFormatted;
          }
          setHasMore(mainFormatted.length === PAGE_SIZE);
          setPage(currentPage + 1);
        }

        if (isCoachingNow && isOnline && finalDisplayed.length > 0) {
          const ids = finalDisplayed.map(s => s.id).filter(Boolean);
          fetchExtraBatchesByStudentIds(effectiveInstitutionId, ids).then((map) => {
            setStudentExtraBatchesMap(prev => (reset || hasSearch ? map : { ...prev, ...map }));
          });
        } else if (!isCoachingNow) {
          setStudentExtraBatchesMap({});
        }
      } else if (!isOnline && reset) {
         setStudents([]);
      }
    } catch (err: any) {
      console.error("fetchStudents error:", err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [effectiveInstitutionId, selectedClass.id, page, searchQuery, activeYearId, readOnly, selectedYear?.id, sessionFilter, academicYears, showInactive, isOnline]);

  useEffect(() => {
    fetchStudents(true);
  }, [sessionFilter]);


  useEffect(() => {
    // Clear any leftover old student cache patterns from previous selective column runs
    requestManager.invalidatePattern('fetch:students:students:');
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => fetchStudents(true), 400);
    return () => clearTimeout(timer);
  }, [searchQuery, dataVersion]);

  useEffect(() => {
    fetchTemplates();
  }, [effectiveInstitutionId, fetchTemplates]);

  const toggleSelectAll = () => {
    if (selectedIds.size === students.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(students.map(s => s.id)));
    }
  };

  const handlePremiumSMS = async () => {
    if (isSendingRef.current) return;
    if (!selectedTemplate || selectedIds.size === 0 || !effectiveInstitutionId) return;
    isSendingRef.current = true;
    setSending(true);
    try {
      const selectedStudents = students.filter(s => selectedIds.has(s.id) && s.is_active !== false);
      
      if (selectedStudents.length === 0) {
        setStatusModal({ show: true, type: 'error', title: 'Error', message: 'No active students selected.' });
        return;
      }

      await smsApi.sendBulk(effectiveInstitutionId, selectedStudents, selectedTemplate.body);
      setStatusModal({ show: true, type: 'success', title: 'সাফল্য', message: t('sms_success', lang) });
      setIsSelectionMode(false);
      setSelectedIds(new Set());
    } catch (err: any) {
      const isBal = err.message.toLowerCase().includes('balance');
      setStatusModal({ show: true, type: isBal ? 'balance' : 'error', title: isBal ? 'ব্যালেন্স শেষ!' : 'ব্যর্থ', message: err.message });
    } finally { 
      isSendingRef.current = false;
      setSending(false); 
    }
  };

  const handleBranchTransferComplete = useCallback(async (transferredIds?: string[]) => {
    const movedSet = new Set(transferredIds || []);
    if (movedSet.size > 0) {
      setStudents(prev => prev.filter(s => !movedSet.has(s.id)));
    }
    setSelectedIds(new Set());
    setIsSelectionMode(false);

    // Invalidate all student, class, attendance, fee, and stats caches immediately
    requestManager.invalidatePattern('fetch:students:');
    requestManager.invalidatePattern('v6_students:');
    requestManager.invalidatePattern('v10_students:');
    requestManager.invalidatePattern('v10_sub_students:');
    requestManager.invalidatePattern('students');
    requestManager.invalidatePattern('classes');
    requestManager.invalidatePattern('attendance');
    requestManager.invalidatePattern('fees');
    requestManager.invalidatePattern('student_counts:');
    requestManager.invalidatePattern('stats:');
    requestManager.invalidatePattern('dashboard_');

    if (effectiveInstitutionId) {
      offlineApi.removeCache(`students_${effectiveInstitutionId}`);
      offlineApi.removeCache(`classes_${effectiveInstitutionId}`);
      try {
        await Promise.all([
          CacheService.clearCache('students', effectiveInstitutionId),
          CacheService.clearCache('attendance', effectiveInstitutionId),
          CacheService.clearCache('attendance_daily', effectiveInstitutionId),
          CacheService.clearCache('fees', effectiveInstitutionId),
          CacheService.clearCache('stats', effectiveInstitutionId),
        ]);
      } catch (e) {
        console.warn('CacheService clear warning after branch transfer:', e);
      }
    }

    triggerRefresh();
    fetchChildBranches();
    fetchStudents(true);
  }, [effectiveInstitutionId, triggerRefresh, fetchChildBranches, fetchStudents]);

  const primaryActiveClassStudents = useMemo(() => {
    return students
      .filter(
        s =>
          s.class_id === selectedClass.id &&
          s.is_active !== false &&
          s.roll !== null &&
          s.roll !== undefined &&
          Number(s.roll) > 0
      )
      .sort((a, b) => Number(a.roll) - Number(b.roll));
  }, [students, selectedClass.id]);

  const rollReorderChanges = useMemo(() => {
    return primaryActiveClassStudents
      .map((student, idx) => ({
        student,
        oldRoll: Number(student.roll),
        newRoll: idx + 1,
      }))
      .filter(item => item.oldRoll !== item.newRoll);
  }, [primaryActiveClassStudents]);

  const handleToggleAutoRollReorder = async (nextValue: boolean) => {
    if (!effectiveInstitutionId) return;
    if (!isOnline) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অফলাইন' : 'Offline',
        message: lang === 'bn' ? 'সেটিংস পরিবর্তন করতে ইন্টারনেট সংযোগ প্রয়োজন।' : 'Internet connection is required to update settings.',
      });
      return;
    }

    const prevValue = autoRollReorderOnDelete;
    setAutoRollReorderOnDelete(nextValue);
    setIsSavingAutoRollToggle(true);
    try {
      const { data: instRow, error: fetchErr } = await supabase
        .from('institutions')
        .select('config_json')
        .eq('id', effectiveInstitutionId)
        .single();
      if (fetchErr) throw fetchErr;

      let currentConfig: Record<string, any> = {};
      if (typeof instRow?.config_json === 'string') {
        try { currentConfig = JSON.parse(instRow.config_json); } catch { currentConfig = {}; }
      } else if (instRow?.config_json && typeof instRow.config_json === 'object') {
        currentConfig = instRow.config_json;
      }

      const updatedConfig = {
        ...currentConfig,
        auto_roll_reorder_on_delete: nextValue,
      };

      const { error: updateErr } = await supabase
        .from('institutions')
        .update({ config_json: updatedConfig })
        .eq('id', effectiveInstitutionId);
      if (updateErr) throw updateErr;

      triggerRefresh();
    } catch (err: any) {
      setAutoRollReorderOnDelete(prevValue);
      console.error('Auto roll reorder toggle error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ত্রুটি' : 'Error',
        message: err?.message || (lang === 'bn' ? 'সেটিংস সেভ করা যায়নি।' : 'Could not save setting.'),
      });
    } finally {
      setIsSavingAutoRollToggle(false);
    }
  };

  const handleCompactRollNumbers = async () => {
    if (!effectiveInstitutionId) return;
    if (!isOnline) {
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'অফলাইন' : 'Offline',
        message: lang === 'bn' ? 'রোল সিরিয়াল ঠিক করতে ইন্টারনেট সংযোগ প্রয়োজন।' : 'Internet connection is required to re-order roll numbers.',
      });
      return;
    }
    if (rollReorderChanges.length === 0) return;

    setIsReorderingRolls(true);
    try {
      const CHUNK_SIZE = 10;

      // Pass 1: Move all changing students to temporary collision-free rolls (100000 + idx)
      for (let i = 0; i < rollReorderChanges.length; i += CHUNK_SIZE) {
        const chunk = rollReorderChanges.slice(i, i + CHUNK_SIZE);
        const results = await Promise.all(
          chunk.map((item, offset) =>
            supabase
              .from('students')
              .update({ roll: 100000 + i + offset })
              .eq('id', item.student.id)
              .eq('institution_id', effectiveInstitutionId)
          )
        );
        const failed = results.find(r => r.error);
        if (failed?.error) throw failed.error;
      }

      // Pass 2: Assign final compacted rolls (1..N)
      for (let i = 0; i < rollReorderChanges.length; i += CHUNK_SIZE) {
        const chunk = rollReorderChanges.slice(i, i + CHUNK_SIZE);
        const results = await Promise.all(
          chunk.map(item =>
            supabase
              .from('students')
              .update({ roll: item.newRoll })
              .eq('id', item.student.id)
              .eq('institution_id', effectiveInstitutionId)
          )
        );
        const failed = results.find(r => r.error);
        if (failed?.error) throw failed.error;
      }

      requestManager.invalidatePattern('fetch:students:');
      requestManager.invalidatePattern('v6_students:');
      requestManager.invalidatePattern('v10_students:');
      requestManager.invalidatePattern('v10_sub_students:');
      requestManager.invalidatePattern('students');
      requestManager.invalidatePattern('stats:');
      requestManager.invalidatePattern('dashboard_');
      offlineApi.removeCache(`students_${effectiveInstitutionId}`);
      try {
        await CacheService.clearCache('students', effectiveInstitutionId);
      } catch (cacheErr) {
        console.warn('CacheService clear warning after roll reorder:', cacheErr);
      }

      await fetchStudents(true);
      triggerRefresh();
      setShowRollReorderModal(false);
      setStatusModal({
        show: true,
        type: 'success',
        title: lang === 'bn' ? 'সফল হয়েছে' : 'Success',
        message:
          lang === 'bn'
            ? `${rollReorderChanges.length} জন শিক্ষার্থীর রোল সিরিয়াল সফলভাবে ঠিক করা হয়েছে।`
            : `Successfully re-ordered roll numbers for ${rollReorderChanges.length} students.`,
      });
    } catch (err: any) {
      console.error('Roll reorder error:', err);
      setStatusModal({
        show: true,
        type: 'error',
        title: lang === 'bn' ? 'ত্রুটি' : 'Error',
        message: err?.message || (lang === 'bn' ? 'রোল সিরিয়াল ঠিক করা যায়নি।' : 'Failed to re-order roll numbers.'),
      });
    } finally {
      setIsReorderingRolls(false);
    }
  };

  const canSendSystemSMS = true;
  const canSendFreeSMS = true;
  const isDark = madrasah?.theme === 'dark';

  if (isCoachingInstitution(madrasah) && showInquiriesView) {
    return (
      <AdmissionInquiryManager
        lang={lang}
        madrasah={madrasah || null}
        readOnly={readOnly || isStudentsReadOnly}
        onBack={() => setShowInquiriesView(false)}
        profile={profile}
        role={profile?.role}
        dataVersion={dataVersion}
        onConvertToStudent={(inquiry) => {
          if (onConvertInquiry) {
            onConvertInquiry(inquiry);
          } else {
            onAddClick();
          }
        }}
      />
    );
  }

  return (
    <div className="animate-in slide-in-from-right-4 duration-700 pb-24 space-y-8">
      {/* Enhanced Header */}
      <div className="relative overflow-hidden rounded-[2.5rem] p-6 bg-gradient-to-br from-[#2563EB] via-[#1D4ED8] to-[#1E40AF] shadow-[0_20px_50px_-15px_rgba(37,99,235,0.3)] border border-white/20">
        <div className="absolute top-0 right-0 p-4 opacity-10 rotate-12 animate-pulse">
          <BookOpen size={120} strokeWidth={1} />
        </div>
        <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-white/10 rounded-full blur-3xl" />
        
        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button 
                onClick={onBack} 
                className="w-12 h-12 bg-white/20 backdrop-blur-2xl rounded-[1.2rem] flex items-center justify-center text-white active:scale-90 transition-all border border-white/30 shadow-xl shrink-0 hover:bg-white/30"
              >
                <ArrowLeft size={24} strokeWidth={3} />
              </button>
              <div>
                <h1 className="text-xl font-black text-white font-noto tracking-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.2)]">
                  {selectedClass.class_name}
                </h1>
                <div className="flex items-center gap-2 mt-1">
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  {(() => {
                    const subClassCount = students.filter(s => s.class_id !== selectedClass.id && s.sub_class_id === selectedClass.id).length;
                    return (
                      <p className="text-white/80 text-[10px] font-black uppercase tracking-[0.2em]">
                        {students.length} {t('students', lang)}
                        {subClassCount > 0 ? ` (${subClassCount} ${lang === 'bn' ? 'সাব-ক্লাস' : 'Sub-Class'})` : ''}
                      </p>
                    );
                  })()}
                </div>
                {isCoachingInstitution(madrasah) && (selectedClass.batch_days || selectedClass.batch_time) && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    {selectedClass.batch_days && (
                      <span className="px-2 py-0.5 rounded-lg bg-white/20 border border-white/25 text-white text-[10px] font-black font-noto">
                        {selectedClass.batch_days}
                      </span>
                    )}
                    {selectedClass.batch_time && (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-400/25 border border-emerald-200/30 text-white text-[10px] font-black font-noto">
                        {selectedClass.batch_time}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isSelectionMode && (
                <button 
                  onClick={toggleSelectAll} 
                  className="h-12 px-4 rounded-[1.2rem] bg-white/20 backdrop-blur-2xl text-white border border-white/30 font-black text-[10px] uppercase shadow-xl active:scale-95 transition-all hover:bg-white/30"
                >
                  {selectedIds.size === students.length ? t('clear', lang) : t('all', lang)}
                </button>
              )}
          <button 
            onClick={() => { setIsSelectionMode(!isSelectionMode); setSelectedIds(new Set()); }} 
            className={`w-11 h-11 rounded-[1.2rem] border flex items-center justify-center transition-all active:scale-95 shadow-xl ${isSelectionMode ? 'bg-white text-[#2563EB] border-white' : 'bg-white/20 backdrop-blur-2xl text-white border-white/30 hover:bg-white/30'}`}
          >
            {isSelectionMode ? <X size={22} strokeWidth={3} /> : <MessageSquare size={22} strokeWidth={2.5} />}
          </button>
          {!isSelectionMode && canAdd && !readOnly && (
            <button
              onClick={() => setShowRollReorderModal(true)}
              title={lang === 'bn' ? 'রোল সিরিয়াল ঠিক করুন' : 'Re-order Roll Numbers'}
              className="w-11 h-11 rounded-[1.2rem] bg-white/20 backdrop-blur-2xl text-white border border-white/30 flex items-center justify-center active:scale-90 transition-all shadow-xl hover:bg-white/30"
            >
              <ListOrdered size={20} strokeWidth={2.5} />
            </button>
          )}
          {!isSelectionMode && isCoachingInstitution(madrasah) && (
            <button
              onClick={() => setShowInquiriesView(true)}
              title={lang === 'bn' ? 'ভর্তি আগ্রহী / ইনকোয়ারি' : 'Admission Inquiries'}
              className="h-11 px-3 rounded-[1.2rem] bg-emerald-500/90 hover:bg-emerald-500 backdrop-blur-2xl text-white border border-white/30 flex items-center gap-1.5 active:scale-90 transition-all shadow-xl text-[10px] font-black font-noto whitespace-nowrap"
            >
              <UserCheck size={16} strokeWidth={2.5} />
              <span className="hidden sm:inline">{lang === 'bn' ? 'ভর্তি আগ্রহী' : 'Inquiries'}</span>
            </button>
          )}
          {!isSelectionMode && canAdd && (
            <button 
              onClick={() => {
                if (!isOnline) {
                  setStatusModal({ show: true, type: 'error', title: 'Offline', message: 'Internet required to add students.' });
                  setTimeout(() => setStatusModal(prev => ({ ...prev, show: false })), 3000);
                  return;
                }
                onAddClick();
              }} 
              className={`w-11 h-11 rounded-[1.2rem] flex items-center justify-center active:scale-90 transition-all border shadow-xl ${!isOnline ? 'bg-slate-400 text-white border-slate-400 cursor-not-allowed' : 'bg-white text-[#2563EB] border-white hover:shadow-[#2563EB]/20'}`}
            >
              <Plus size={24} strokeWidth={3} />
            </button>
          )}
            </div>
          </div>

          {isStudentsReadOnly && (
            <div className="px-4 py-2 rounded-2xl bg-amber-500/20 border border-amber-300/40 text-amber-50 text-xs font-black font-noto flex items-center gap-2">
              <span>👁️</span>
              <span>
                {lang === 'bn'
                  ? 'শুধু দেখার মোড (View Only) — শিক্ষার্থী যোগ, এডিট বা মুছে ফেলা বন্ধ আছে'
                  : 'View Only Mode — adding, editing, and deleting students are disabled'}
              </span>
            </div>
          )}

          {/* Search Bar & Filter */}
          <div className="flex gap-2">
            <div className="relative group flex-1">
              <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-white/60 group-focus-within:text-white transition-colors" size={20} strokeWidth={3} />
              <input 
                type="text" 
                placeholder={t('search_placeholder', lang)}
                className="w-full h-14 pl-14 pr-6 bg-white/10 backdrop-blur-2xl border-2 border-white/20 rounded-[1.5rem] outline-none text-white font-black text-base placeholder:text-white/40 focus:border-white/40 focus:bg-white/20 transition-all shadow-inner"
                value={searchQuery} 
                onChange={(e) => setSearchQuery(e.target.value)} 
              />
            </div>
            <button
              onClick={() => {
                setShowInactive(!showInactive);
                fetchStudents(true);
              }}
              className={`h-14 px-4 rounded-[1.5rem] border-2 transition-all flex items-center gap-2 font-black text-[10px] uppercase tracking-wider shadow-lg ${
                showInactive 
                ? 'bg-white text-[#2563EB] border-white' 
                : 'bg-white/10 backdrop-blur-2xl text-white border-white/20 hover:bg-white/20'
              }`}
              title={lang === 'bn' ? 'ইন-অ্যাক্টিভ শিক্ষার্থী দেখুন' : 'Show Inactive Students'}
            >
              <UserX size={18} strokeWidth={3} />
              <span className="hidden sm:inline">{lang === 'bn' ? 'ইন-অ্যাক্টিভ' : 'Inactive'}</span>
            </button>
          </div>

          {/* Session Filter Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-white/10 backdrop-blur-2xl rounded-2xl border border-white/20 w-full overflow-x-auto no-scrollbar">
            <button
              onClick={() => setSessionFilter('all')}
              className={`flex-1 min-w-[90px] py-2.5 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
                sessionFilter === 'all'
                  ? 'bg-white text-[#2563EB] shadow-md'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              <Users size={13} />
              <span>{lang === 'bn' ? 'সকল শিক্ষার্থী' : 'All Students'}</span>
            </button>
            
            <button
              onClick={() => setSessionFilter('current')}
              className={`flex-1 min-w-[90px] py-2.5 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
                sessionFilter === 'current'
                  ? 'bg-white text-[#2563EB] shadow-md'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              <CheckCircle2 size={13} />
              <span>{lang === 'bn' ? 'বর্তমান সেশন' : 'Current Session'}</span>
            </button>

            <button
              onClick={() => setSessionFilter('advance')}
              className={`flex-1 min-w-[90px] py-2.5 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
                sessionFilter === 'advance'
                  ? 'bg-amber-400 text-slate-900 shadow-md font-black'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              <Sparkles size={13} />
              <span>{lang === 'bn' ? 'অগ্রিম সেশন' : 'Advance Session'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Student List Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {students.map(student => {
          const studentYear = academicYears.find(y => y.id === student.academic_year_id);
          const isAdvanceSession = Boolean(
            student.academic_year_id && activeYearId && student.academic_year_id !== activeYearId
          );
          const yearName = studentYear?.year_name || '';
          const badgeText = yearName 
            ? `${yearName} • ${lang === 'bn' ? 'অগ্রিম সেশন' : 'Advance'}`
            : (lang === 'bn' ? 'অগ্রিম সেশন' : 'Advance Session');
          const guardianText =
            student.guardian_name && student.guardian_name.trim() && student.guardian_name.trim() !== '-'
              ? student.guardian_name.trim()
              : '';
          const sectionText = student.section?.trim() || '';
          const regText = student.registration_number?.trim() || '';
          const isSubClassStudent = student.class_id !== selectedClass.id && student.sub_class_id === selectedClass.id;
          const isExtraBatchStudent = isCoachingInstitution(madrasah) && student.class_id !== selectedClass.id && extraBatchStudentIds.has(student.id);
          const mainClassName = student.classes?.class_name || allClassesMap[student.class_id] || '';
          const subClassName = student.sub_class_id && student.sub_class_id !== student.class_id ? (allClassesMap[student.sub_class_id] || '') : '';
          const enrolledExtraNames = isCoachingInstitution(madrasah)
            ? (studentExtraBatchesMap[student.id] || [])
                .filter((cid) => cid !== student.class_id && cid !== selectedClass.id)
                .map((cid) => allClassesMap[cid])
                .filter(Boolean)
            : [];
          const hasSubtitle = Boolean(guardianText || sectionText || regText || isSubClassStudent || isExtraBatchStudent || subClassName || enrolledExtraNames.length > 0);

          return (
            <div 
              key={student.id} 
              onClick={() => isSelectionMode ? (setSelectedIds(prev => { const n = new Set(prev); if(n.has(student.id)) n.delete(student.id); else n.add(student.id); return n; })) : onStudentClick(student)}
              className={`group p-3.5 sm:p-4 ${isAdvanceSession ? 'pt-7' : ''} rounded-[1.8rem] sm:rounded-[2rem] border-2 transition-all flex flex-col justify-between shadow-sm hover:shadow-xl active:scale-[0.98] cursor-pointer relative overflow-hidden ${
                isSelectionMode && selectedIds.has(student.id) 
                  ? (isDark ? 'bg-blue-600/20 border-[#2563EB] shadow-[#2563EB]/20' : 'bg-blue-50 border-[#2563EB] shadow-[#2563EB]/10') 
                  : (isDark ? 'bg-slate-800 border-slate-700 hover:border-[#2563EB]/40 hover:bg-slate-700/50' : 'bg-white border-slate-100 hover:border-[#2563EB]/20')
              }`}
            >
              {isAdvanceSession && (
                <div className="absolute top-2 right-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[8px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full shadow-sm z-10 flex items-center gap-1 animate-pulse">
                  <Sparkles size={10} />
                  {badgeText}
                </div>
              )}
              <div className="w-full flex items-center justify-between gap-2.5">
                <div className={`flex items-center gap-3 flex-1 min-w-0 relative ${student.is_active === false ? 'opacity-70' : ''}`}>
                  <div className="relative shrink-0">
                    <div className={`w-11 h-11 sm:w-12 sm:h-12 rounded-[0.95rem] flex flex-col items-center justify-center shrink-0 border-2 shadow-inner transition-all duration-300 ${
                      isSelectionMode && selectedIds.has(student.id) 
                        ? 'bg-[#2563EB] text-white border-[#2563EB]' 
                        : (isDark ? 'bg-slate-800 text-blue-400 border-slate-700 group-hover:bg-slate-700 group-hover:border-[#2563EB]/40' : 'bg-slate-50 text-[#2563EB] border-slate-100 group-hover:bg-blue-50 group-hover:border-[#2563EB]/20')
                    }`}>
                      <span className={`text-[7.5px] font-black leading-none uppercase tracking-wider ${isSelectionMode && selectedIds.has(student.id) ? 'opacity-70' : 'opacity-40'}`}>
                        {t('roll', lang)}
                      </span>
                      <span className="text-sm sm:text-base font-black leading-none mt-0.5">{student.roll || '-'}</span>
                    </div>
                    {isSelectionMode && (
                      <div className={`absolute -top-1.5 -right-1.5 w-6 h-6 rounded-lg flex items-center justify-center shadow-lg border-2 transition-all duration-300 ${selectedIds.has(student.id) ? 'bg-[#2563EB] text-white border-white scale-110' : (isDark ? 'bg-slate-800 text-slate-600 border-slate-700' : 'bg-white text-slate-200 border-slate-100')}`}>
                        <Check size={14} strokeWidth={4} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1.5">
                      <h3 className={`font-black text-sm sm:text-base font-noto whitespace-normal break-words leading-snug group-hover:text-[#2563EB] transition-colors ${
                        isDark ? 'text-slate-100' : 'text-[#1E3A8A]'
                      }`}>
                        {student.student_name}
                      </h3>
                      {student.is_active === false && (
                        <UserX size={15} className="text-red-500 shrink-0 mt-0.5" strokeWidth={2.5} />
                      )}
                    </div>
                    {(student as any).is_promoted_from_archived_year && (student as any).promoted_to_class_name && (
                      <div className="mt-1 print:hidden no-print">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9px] font-black font-noto border whitespace-nowrap ${
                          isDark
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-amber-50 text-amber-700 border-amber-200/80'
                        }`}>
                          {lang === 'bn'
                            ? `প্রমোট → ${(student as any).promoted_to_class_name}`
                            : `Promoted → ${(student as any).promoted_to_class_name}`}
                        </span>
                      </div>
                    )}
                    {hasSubtitle && (
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {guardianText && (
                          <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider group-hover:text-[#2563EB]/60 transition-colors break-words">
                            {guardianText}
                          </p>
                        )}
                        {sectionText && (
                          <>
                            {guardianText && <span className="w-1 h-1 bg-slate-300 rounded-full shrink-0" />}
                            <p className="text-[10px] font-black text-blue-500 uppercase tracking-wider">{sectionText}</p>
                          </>
                        )}
                        {regText && (
                          <>
                            {(guardianText || sectionText) && <span className="w-1 h-1 bg-slate-300 rounded-full shrink-0" />}
                            <p className="text-[9px] font-black text-amber-600 dark:text-amber-400 uppercase tracking-wider bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded-md border border-amber-200/50 dark:border-amber-800/30 whitespace-nowrap">
                              {lang === 'bn' ? 'রেজিঃ' : 'Reg:'} {regText}
                            </p>
                          </>
                        )}
                        {isSubClassStudent && (
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                            isDark ? 'bg-indigo-900/40 text-indigo-300 border-indigo-700/50' : 'bg-indigo-50 text-indigo-600 border-indigo-200/70'
                          }`}>
                            {lang === 'bn'
                              ? `সাব-ক্লাস • মূল: ${mainClassName || '...'}`
                              : `Sub-Class • Main: ${mainClassName || '...'}`}
                          </span>
                        )}
                        {!isSubClassStudent && subClassName && (
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                            isDark ? 'bg-emerald-900/30 text-emerald-300 border-emerald-700/40' : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                          }`}>
                            {lang === 'bn' ? `+ সাব: ${subClassName}` : `+ Sub: ${subClassName}`}
                          </span>
                        )}
                        {isExtraBatchStudent && !isSubClassStudent && (
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                            isDark ? 'bg-indigo-900/40 text-indigo-300 border-indigo-700/50' : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          }`}>
                            {lang === 'bn'
                              ? `অতিরিক্ত ব্যাচ${mainClassName ? ` • মূল: ${mainClassName}` : ''}`
                              : `Extra Batch${mainClassName ? ` • Main: ${mainClassName}` : ''}`}
                          </span>
                        )}
                        {enrolledExtraNames.map((bName, i) => (
                          <span key={i} className={`text-[9px] font-black px-2 py-0.5 rounded-md border font-noto whitespace-nowrap ${
                            isDark ? 'bg-indigo-900/35 text-indigo-300 border-indigo-700/50' : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          }`}>
                            + {bName}
                          </span>
                        ))}
                      </div>
                    )}
                    {isCoachingInstitution(madrasah) && (() => {
                      const alert = getCoachingAlertState(student);
                      const hasAny = Boolean(student.admission_date || student.course_end_date || student.next_due_date || alert.isCoursePackage);
                      if (!hasAny) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1 mt-1.5">
                          {student.admission_date && (
                            <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black font-noto border whitespace-nowrap ${
                              isDark ? 'bg-blue-500/15 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-100'
                            }`}>
                              {lang === 'bn' ? `ভর্তি: ${formatShortCoachingDate(student.admission_date, lang)}` : `Adm: ${formatShortCoachingDate(student.admission_date, lang)}`}
                            </span>
                          )}
                          {student.course_end_date && (
                            <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black font-noto border whitespace-nowrap ${
                              alert.isExpired
                                ? 'bg-red-500 text-white border-red-600'
                                : isDark
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {lang === 'bn'
                                ? `মেয়াদ: ${formatShortCoachingDate(student.course_end_date, lang)}${alert.isExpired ? ' !' : ''}`
                                : `End: ${formatShortCoachingDate(student.course_end_date, lang)}${alert.isExpired ? ' !' : ''}`}
                            </span>
                          )}
                          {alert.isCoursePackage && (
                            <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black font-noto border whitespace-nowrap ${
                              alert.due > 0
                                ? isDark
                                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                                : isDark
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}>
                              {lang === 'bn'
                                ? `জমা: ${formatMoney(alert.paid, lang)}/${formatMoney(alert.total, lang)} | বকেয়া: ${formatMoney(alert.due, lang)}`
                                : `${formatMoney(alert.paid, lang)}/${formatMoney(alert.total, lang)} | Due: ${formatMoney(alert.due, lang)}`}
                            </span>
                          )}
                          {!alert.isExpired && alert.isDueDatePassed && student.next_due_date && (
                            <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black font-noto border whitespace-nowrap bg-red-500 text-white border-red-600">
                              {lang === 'bn'
                                ? `বকেয়া তারিখ: ${formatShortCoachingDate(student.next_due_date, lang)}`
                                : `Overdue: ${formatShortCoachingDate(student.next_due_date, lang)}`}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
                {!isSelectionMode && (
                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    <button 
                      onClick={(e) => { e.stopPropagation(); window.location.href = `tel:${student.guardian_phone}`; }} 
                      title="সাধারণ ফোন কল"
                      className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center border-2 shadow-sm active:scale-90 transition-all hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] hover:shadow-[#2563EB]/20 ${
                        isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-slate-50 text-[#2563EB] border-slate-100'
                      }`}
                    >
                      <Phone size={14} fill="currentColor" />
                    </button>
                    <button 
                      onClick={(e) => { e.stopPropagation(); openWhatsAppChooser(student.guardian_phone); }} 
                      title="হোয়াটসঅ্যাপ চ্যাট / কল"
                      className="w-8 h-8 sm:w-9 sm:h-9 bg-emerald-500 text-white rounded-xl flex items-center justify-center shadow-md shadow-emerald-200 active:scale-90 transition-all hover:rotate-6 hover:shadow-emerald-300"
                    >
                      <PhoneCall size={14} fill="currentColor" />
                    </button>
                    {isLiveChatEnabled && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); handleVoiceCall(student); }} 
                        title={lang === 'bn' ? '১-টু-১ ডিরেক্ট অ্যাপ কল (অভিভাবকের সাথে সরাসরি কথা বলুন)' : '1-to-1 Direct App Call'}
                        className="w-8 h-8 sm:w-9 sm:h-9 bg-gradient-to-tr from-indigo-600 to-violet-500 text-white rounded-xl flex items-center justify-center shadow-md shadow-indigo-200 active:scale-90 transition-all hover:scale-105 hover:shadow-indigo-400 group"
                      >
                        <Mic size={14} className="group-hover:scale-110 transition-transform" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        
        {loading && (
          <div className="col-span-full flex flex-col items-center justify-center py-16 space-y-3">
            <div className={`w-14 h-14 rounded-[1.2rem] flex items-center justify-center ${isDark ? 'bg-blue-500/20' : 'bg-blue-50'}`}>
              <Loader2 className="animate-spin text-[#2563EB]" size={28} />
            </div>
            <p className="text-[10px] font-black text-[#2563EB] uppercase tracking-[0.3em] animate-pulse">{t('searching', lang)}</p>
          </div>
        )}
        
        {!loading && hasMore && (
           <button 
             onClick={() => fetchStudents()} 
             disabled={loadingMore} 
             className={`col-span-full h-16 mt-2 rounded-[1.5rem] text-[#2563EB] font-black text-[11px] uppercase tracking-[0.25em] border-2 border-[#2563EB]/10 shadow-sm active:scale-95 transition-all flex items-center justify-center gap-3 group ${isDark ? 'bg-slate-800 hover:bg-slate-700 hover:border-[#2563EB]/30' : 'bg-white hover:bg-blue-50 hover:border-[#2563EB]/30'}`}
           >
              {loadingMore ? <Loader2 className="animate-spin" size={20} /> : (
                <>
                  <span>{lang === 'bn' ? 'আরও লোড করুন' : 'Load More Students'}</span>
                  <ChevronDown size={18} className="group-hover:translate-y-1 transition-transform" strokeWidth={3} />
                </>
              )}
           </button>
        )}
      </div>

      {isSelectionMode && selectedIds.size > 0 && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+95px)] left-1/2 -translate-x-1/2 w-[94%] max-w-md z-[150] animate-in slide-in-from-bottom-10">
          <div className={`backdrop-blur-xl rounded-[2rem] p-4 shadow-2xl border flex flex-col gap-3 ${isDark ? 'bg-slate-900/95 border-[#2563EB]/30' : 'bg-white/95 border-[#2563EB]/20'}`}>
            <button onClick={() => setShowTemplateMenu(!showTemplateMenu)} className={`w-full h-[54px] flex items-center justify-between px-5 rounded-xl border-2 font-black text-sm transition-all ${isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}>
              <div className="flex items-center gap-3 truncate"><BookOpen size={18} className="text-[#2563EB]" /><span className={`truncate font-noto ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>{selectedTemplate ? selectedTemplate.title : t('template_title', lang)}</span></div>
              <ChevronDown size={18} className={`${isDark ? 'text-slate-400' : 'text-slate-500'} transition-transform ${showTemplateMenu ? 'rotate-180' : ''}`} />
            </button>
            {showTemplateMenu && (
              <div className={`absolute bottom-[calc(100%-40px)] left-0 right-0 mb-3 rounded-xl shadow-2xl border max-h-60 overflow-y-auto p-1 z-[160] ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'}`}>
                {templates.map(tmp => (
                  <button key={tmp.id} onClick={() => { setSelectedTemplate(tmp); setShowTemplateMenu(false); }} className={`w-full text-left px-4 py-3 rounded-lg flex items-center justify-between mb-1 last:mb-0 transition-colors ${selectedTemplate?.id === tmp.id ? 'bg-[#2563EB] text-white shadow-xl' : (isDark ? 'hover:bg-slate-700 text-slate-400' : 'hover:bg-slate-50 text-slate-700')}`}>
                    <span className="text-[11px] font-black truncate font-noto">{tmp.title}</span>
                    {selectedTemplate?.id === tmp.id && <Check size={16} strokeWidth={4} />}
                  </button>
                ))}
              </div>
            )}
            <div className={`grid ${canUseVoice ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
              {canSendSMS && <button onClick={handlePremiumSMS} disabled={sending || !selectedTemplate} className="h-11 bg-[#2563EB] text-white rounded-full font-black text-[9px] uppercase shadow-lg flex items-center justify-center gap-2">{sending ? <Loader2 size={14} /> : <MessageSquare size={14} fill="currentColor" />} {t('system_sms', lang)}</button>}
              {canSendSMS && <button onClick={() => { if(!selectedTemplate) return; const phones = students.filter(s => selectedIds.has(s.id)).map(s => s.guardian_phone).join(','); window.location.href = `sms:${phones}?body=${encodeURIComponent(selectedTemplate.body)}`; }} disabled={!selectedTemplate} className="h-11 bg-[#1E3A8A] text-white rounded-full font-black text-[9px] uppercase shadow-lg flex items-center justify-center gap-2"><Smartphone size={14} fill="currentColor" /> {t('native_sms', lang)}</button>}
              {canUseVoice && (
                <button 
                  onClick={() => onNavigateToVoiceBroadcast?.(Array.from(selectedIds))} 
                  className="h-11 bg-emerald-600 text-white rounded-full font-black text-[9px] uppercase shadow-lg flex items-center justify-center gap-2"
                >
                  <PhoneCall size={14} fill="currentColor" />
                  {lang === 'bn' ? 'ভয়েস কল' : 'Voice Call'}
                </button>
              )}
            </div>
            {isMainAccountAdmin && childBranches.length > 0 && (
              <button
                type="button"
                onClick={() => setShowBranchTransferModal(true)}
                className="w-full h-11 bg-blue-600 hover:bg-blue-700 text-white rounded-full font-black text-xs font-noto shadow-lg flex items-center justify-center gap-2 transition-colors active:scale-[0.98]"
              >
                <ArrowRightLeft size={15} strokeWidth={2.5} />
                <span>
                  {lang === 'bn'
                    ? `শাখায় ট্রান্সফার (${selectedIds.size} জন)`
                    : `Transfer to Branch (${selectedIds.size})`}
                </span>
              </button>
            )}
            <p className="text-[9px] font-black text-[#2563EB] uppercase tracking-widest text-center">{selectedIds.size} {t('selected', lang)}</p>
          </div>
        </div>
      )}

      {showRegNoModal && createPortal(
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[999] flex items-center justify-center p-4 animate-in fade-in duration-300 overflow-y-auto">
          <div className={`w-full max-w-lg rounded-[2.5rem] shadow-2xl border p-6 md:p-8 my-auto relative ${isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-100 text-slate-900'}`}>
            
            {/* Close Button */}
            <button 
              onClick={() => setShowRegNoModal(false)}
              className={`absolute top-6 right-6 w-10 h-10 rounded-2xl flex items-center justify-center border transition-all active:scale-90 ${isDark ? 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white' : 'bg-slate-50 border-slate-100 text-slate-400 hover:text-slate-800'}`}
            >
              <X size={20} strokeWidth={2.5} />
            </button>

            {/* Modal Header */}
            <div className="flex items-center gap-3 mb-5">
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${isDark ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' : 'bg-blue-50 border-blue-100 text-blue-600'}`}>
                {genTargetField === 'biometric_id' ? <Fingerprint size={24} strokeWidth={2.5} /> : <Hash size={24} strokeWidth={2.5} />}
              </div>
              <div>
                <h2 className="text-xl font-black font-noto tracking-tight">
                  {genTargetField === 'biometric_id'
                    ? (lang === 'bn' ? 'বায়োমেট্রিক আইডি জেনারেটর' : 'Biometric ID Generator')
                    : (lang === 'bn' ? 'রেজিষ্ট্রেশন নম্বর জেনারেটর' : 'Registration No Manager')}
                </h2>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                  {genTargetField === 'biometric_id'
                    ? (lang === 'bn' ? 'ZKTeco হাজিরা মেশিনের জন্য শুধু সংখ্যা (0-9) আইডি' : 'Numeric Only (0-9) for ZKTeco Biometric Device')
                    : (lang === 'bn' ? 'স্বয়ংক্রিয় রেজিষ্ট্রেশন নম্বর তৈরি ও রিসেট' : 'Auto Generate or Clear Registration IDs')}
                </p>
              </div>
            </div>

            {/* Target Field Switcher: Reg No vs Biometric ID */}
            <div className={`flex p-1.5 rounded-2xl border mb-5 ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
              <button
                type="button"
                onClick={() => setGenTargetField('reg_no')}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all ${genTargetField === 'reg_no' ? (isDark ? 'bg-blue-600 text-white shadow-lg' : 'bg-blue-600 text-white shadow-md shadow-blue-500/20') : 'text-slate-400 hover:text-slate-600'}`}
              >
                <Hash size={15} />
                {lang === 'bn' ? 'রেজিষ্ট্রেশন নম্বর' : 'Registration No'}
              </button>
              <button
                type="button"
                onClick={() => setGenTargetField('biometric_id')}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all ${genTargetField === 'biometric_id' ? (isDark ? 'bg-emerald-600 text-white shadow-lg' : 'bg-emerald-600 text-white shadow-md shadow-emerald-500/20') : 'text-slate-400 hover:text-slate-600'}`}
              >
                <Fingerprint size={15} />
                {lang === 'bn' ? 'বায়োমেট্রিক আইডি (Numeric)' : 'Biometric ID (Numeric)'}
              </button>
            </div>

            {/* Tab Selector */}
            <div className={`flex p-1.5 rounded-2xl border mb-5 ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
              <button
                onClick={() => setRegTab('generate')}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${regTab === 'generate' ? (genTargetField === 'biometric_id' ? 'bg-emerald-600 text-white shadow-lg' : 'bg-[#2563EB] text-white shadow-lg shadow-blue-500/20') : 'text-slate-400 hover:text-slate-600'}`}
              >
                <Sparkles size={16} />
                {lang === 'bn' ? 'অটো-জেনারেট' : 'Auto Generate'}
              </button>
              <button
                onClick={() => setRegTab('clear')}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all ${regTab === 'clear' ? 'bg-red-600 text-white shadow-lg shadow-red-500/20' : 'text-slate-400 hover:text-red-500'}`}
              >
                <Trash2 size={16} />
                {lang === 'bn' ? 'বাল্ক রিসেট / ডিলিট' : 'Bulk Clear'}
              </button>
            </div>

            {/* Scope Selection */}
            <div className="space-y-2 mb-4">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                {lang === 'bn' ? 'প্রভাবের এলাকা (Scope)' : 'Target Scope'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRegScope('all')}
                  className={`p-3 rounded-2xl border-2 font-black text-xs text-left transition-all ${regScope === 'all' ? (isDark ? 'bg-blue-600/20 border-blue-500 text-blue-400' : 'bg-blue-50 border-blue-500 text-blue-600') : (isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-600')}`}
                >
                  <p className="font-black">{lang === 'bn' ? 'সকল ক্লাস (All Classes)' : 'All Classes'}</p>
                  <p className="text-[9px] font-bold opacity-70 mt-0.5">{lang === 'bn' ? 'প্রতিষ্ঠানের সকল শিক্ষার্থী' : 'All students in institution'}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setRegScope('current')}
                  className={`p-3 rounded-2xl border-2 font-black text-xs text-left transition-all ${regScope === 'current' ? (isDark ? 'bg-blue-600/20 border-blue-500 text-blue-400' : 'bg-blue-50 border-blue-500 text-blue-600') : (isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-600')}`}
                >
                  <p className="font-black truncate">{selectedClass.class_name}</p>
                  <p className="text-[9px] font-bold opacity-70 mt-0.5">{lang === 'bn' ? 'শুধু বর্তমান শ্রেণীর শিক্ষার্থী' : 'Current class only'}</p>
                </button>
              </div>
            </div>

            {/* Overwrite Mode (Unassigned vs Overwrite All) */}
            <div className="space-y-2 mb-5">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                {lang === 'bn' ? 'নির্ধারণের শর্ত' : 'Assignment Rule'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRegOverwriteMode('unassigned')}
                  className={`p-3 rounded-2xl border-2 font-black text-xs text-left transition-all ${regOverwriteMode === 'unassigned' ? (isDark ? 'bg-emerald-600/20 border-emerald-500 text-emerald-400' : 'bg-emerald-50 border-emerald-500 text-emerald-700') : (isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-600')}`}
                >
                  <p className="font-black flex items-center gap-1.5">
                    <UserCheck size={14} />
                    {lang === 'bn' ? 'শুধু ফাঁকাগুলোতে বসান' : 'Unassigned Only'}
                  </p>
                  <p className="text-[9px] font-bold opacity-70 mt-0.5">{lang === 'bn' ? 'আগের আইডি নষ্ট হবে না' : 'Preserves existing IDs'}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setRegOverwriteMode('all')}
                  className={`p-3 rounded-2xl border-2 font-black text-xs text-left transition-all ${regOverwriteMode === 'all' ? (isDark ? 'bg-amber-600/20 border-amber-500 text-amber-400' : 'bg-amber-50 border-amber-500 text-amber-700') : (isDark ? 'bg-slate-800 border-slate-700 text-slate-400' : 'bg-slate-50 border-slate-100 text-slate-600')}`}
                >
                  <p className="font-black">{lang === 'bn' ? 'সব ওভাররাইট করুন' : 'Overwrite All'}</p>
                  <p className="text-[9px] font-bold opacity-70 mt-0.5">{lang === 'bn' ? 'নতুন করে সিরিয়াল হবে' : 'Replaces all IDs'}</p>
                </button>
              </div>
            </div>

            {regTab === 'generate' ? (
              <div className="space-y-5">
                {/* Pattern Example Input */}
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                    {genTargetField === 'biometric_id'
                      ? (lang === 'bn' ? 'শুরুর সংখ্যা (শুধু সংখ্যা, যেমন 101)' : 'Starting Number (Numeric Only, e.g. 101)')
                      : (lang === 'bn' ? 'প্যাটার্ন বা উদাহরণ ইনপুট (Example Input)' : 'Pattern / Example Input')}
                  </label>
                  <div className="relative">
                    {genTargetField === 'biometric_id' ? (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={bioPatternInput}
                        onChange={(e) => handleBioPatternChange(e.target.value)}
                        placeholder="e.g. 101 or 1001"
                        className={`w-full h-14 px-5 border-2 rounded-2xl font-mono font-black text-base outline-none transition-all ${isDark ? 'bg-slate-800 border-slate-700 text-emerald-400 focus:border-emerald-500' : 'bg-slate-50 border-slate-200 text-emerald-700 focus:border-emerald-500'}`}
                      />
                    ) : (
                      <input
                        type="text"
                        value={regPatternInput}
                        onChange={(e) => setRegPatternInput(e.target.value)}
                        placeholder="e.g. Abc001 or REG100 or 2026-0001"
                        className={`w-full h-14 px-5 border-2 rounded-2xl font-black text-base outline-none transition-all ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500'}`}
                      />
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 font-bold leading-relaxed px-1">
                    {genTargetField === 'biometric_id'
                      ? (lang === 'bn' ? '💡 বায়োমেট্রিক আইডি অবশ্যই শুধু ইংরেজি সংখ্যা (0-9) হতে হবে যাতে ZKTeco ফিঙ্গারপ্রিন্ট মেশিনে সরাসরি কাজ করে।' : '💡 Biometric ID must be pure numbers (0-9) for ZKTeco machines.')
                      : (<>💡 উদাহরণ লিখলে সিস্টেম স্বয়ংক্রিয়ভাবে প্রিফিক্স (<span className="text-blue-500 font-black">{parsedRegPattern.prefix}</span>) এবং ডিজিটের সংখ্যা (<span className="text-blue-500 font-black">{parsedRegPattern.paddingLength} ডিজিট</span>) চিনে নিবে।</>)}
                  </p>
                </div>

                {/* Format Mode Option */}
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                    {lang === 'bn' ? 'জেনারেট করার পদ্ধতি' : 'Generation Method'}
                  </label>
                  <div className="space-y-2">
                    <label className={`flex items-start gap-3 p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${regFormatMode === 'class_serial' ? (isDark ? 'bg-blue-600/10 border-blue-500/50' : 'bg-blue-50/60 border-blue-200') : (isDark ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100')}`}>
                      <input 
                        type="radio" 
                        name="regFormatMode" 
                        checked={regFormatMode === 'class_serial'} 
                        onChange={() => handleRegFormatModeChange('class_serial')}
                        className="mt-1"
                      />
                      <div>
                        <p className="font-black text-xs">{lang === 'bn' ? 'ক্লাসের সিরিয়াল + রোল (Class Serial + Roll)' : 'Class Serial + Roll'}</p>
                        <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                          {genTargetField === 'biometric_id'
                            ? (lang === 'bn' ? 'যেমন: ক্লাস ১ রোল ৫ ➔ 105, ক্লাস ২ রোল ১২ ➔ 212' : 'e.g. Class 1 Roll 5 ➔ 105, Class 2 Roll 12 ➔ 212')
                            : (<>{lang === 'bn' ? 'যেমন: প্লে (১) রোল ১ ➔ ' : 'e.g. Play (1) Roll 1 ➔ '}<span className="font-mono text-blue-500 font-black">{parsedRegPattern.prefix}1{String(1).padStart(parsedRegPattern.paddingLength, '0')}</span></>)}
                        </p>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3 p-3.5 rounded-2xl border-2 cursor-pointer transition-all ${regFormatMode === 'sequential' ? (isDark ? 'bg-blue-600/10 border-blue-500/50' : 'bg-blue-50/60 border-blue-200') : (isDark ? 'bg-slate-800/40 border-slate-700/50' : 'bg-slate-50/50 border-slate-100')}`}>
                      <input 
                        type="radio" 
                        name="regFormatMode" 
                        checked={regFormatMode === 'sequential'} 
                        onChange={() => handleRegFormatModeChange('sequential')}
                        className="mt-1"
                      />
                      <div>
                        <p className="font-black text-xs">{lang === 'bn' ? 'ধারাবাহিক নম্বর (Sequential ID)' : 'Sequential Numbering'}</p>
                        <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                          {genTargetField === 'biometric_id'
                            ? (lang === 'bn' ? `যেমন: ${parsedBioPattern.startNum}, ${parsedBioPattern.startNum + 1}, ${parsedBioPattern.startNum + 2}...` : `e.g. ${parsedBioPattern.startNum}, ${parsedBioPattern.startNum + 1}...`)
                            : (<>{lang === 'bn' ? 'যেমন: ' : 'e.g. '}<span className="font-mono text-blue-500 font-black">{parsedRegPattern.prefix}{String(parsedRegPattern.startNumber).padStart(parsedRegPattern.paddingLength, '0')}</span>, <span className="font-mono text-blue-500 font-black">{parsedRegPattern.prefix}{String(parsedRegPattern.startNumber + 1).padStart(parsedRegPattern.paddingLength, '0')}</span>...</>)}
                        </p>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Auto-Assign for New Students Toggle (only for Registration No) */}
                {genTargetField === 'reg_no' && (
                  <div className={`p-4 rounded-2xl border-2 space-y-3 ${autoAssignNewStudentReg ? (isDark ? 'bg-blue-600/10 border-blue-500/40' : 'bg-blue-50/70 border-blue-200') : (isDark ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200')}`}>
                    <label className="flex items-start gap-3 cursor-pointer">
                      <div className="relative inline-flex items-center mt-0.5 shrink-0">
                        <input
                          type="checkbox"
                          className="peer sr-only"
                          checked={autoAssignNewStudentReg}
                          onChange={(e) => setAutoAssignNewStudentReg(e.target.checked)}
                        />
                        <div className={`w-11 h-6 rounded-full transition-all duration-300 relative ${isDark ? 'bg-slate-700' : 'bg-slate-300'} peer-checked:bg-[#2563EB] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full shadow-inner`}></div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className={`text-xs font-black font-noto ${autoAssignNewStudentReg ? (isDark ? 'text-blue-300' : 'text-blue-800') : (isDark ? 'text-slate-200' : 'text-slate-800')}`}>
                          {lang === 'bn'
                            ? 'নতুন শিক্ষার্থীর জন্য অটো রেজিস্ট্রেশন নম্বর চালু রাখুন'
                            : 'Auto-assign next Registration No. for new students'}
                        </p>
                        <p className="text-[10px] font-bold text-slate-400 mt-0.5 leading-relaxed">
                          {lang === 'bn'
                            ? `নতুন ভর্তি ফরমে উপরের প্যাটার্ন অনুযায়ী (${parsedRegPattern.prefix || 'কোনো প্রিফিক্স ছাড়া'} + পরবর্তী সংখ্যা, শুরু: ${parsedRegPattern.startNumber}) অটো রেজিঃ নম্বর বসবে।`
                            : `New admissions will automatically receive the next sequential Registration No. (Start: ${formatAutoRegPattern(parsedRegPattern)}).`}
                        </p>
                      </div>
                    </label>
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleSaveAutoRegConfigOnly()}
                        disabled={isSavingAutoRegConfig || isProcessingRegNo}
                        className={`px-3.5 py-2 rounded-xl text-[11px] font-black font-noto flex items-center gap-1.5 border transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                          isDark
                            ? 'bg-slate-900 border-slate-700 text-blue-400 hover:bg-slate-800'
                            : 'bg-white border-blue-200 text-blue-700 hover:bg-blue-50 shadow-xs'
                        }`}
                      >
                        {isSavingAutoRegConfig ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} strokeWidth={3} />}
                        <span>{lang === 'bn' ? 'শুধু অটো-সেটিংস সেভ করুন' : 'Save Auto Setting'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Sample Live Preview Box */}
                <div className={`p-4 rounded-2xl border-2 space-y-2 ${isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                      <Eye size={14} className="text-blue-500" />
                      {lang === 'bn' ? 'নমুনা লাইভ প্রিভিউ' : 'Live Sample Preview'}
                    </span>
                    <span className="text-[9px] font-bold text-blue-500 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded-md">
                      {regScope === 'all' ? (lang === 'bn' ? 'সকল ক্লাস' : 'All Classes') : selectedClass.class_name}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {regNoPreviewList.map((item, idx) => (
                      <div key={idx} className={`p-2.5 rounded-xl border flex items-center justify-between text-xs ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200/80 shadow-xs'}`}>
                        <div className="truncate pr-2">
                          <p className="font-black truncate text-[11px]">{item.class_name}</p>
                          <p className="text-[9px] text-slate-400 font-bold">রোল: {item.roll}</p>
                        </div>
                        <span className={`font-mono font-black text-xs px-2 py-1 rounded-lg shrink-0 border ${genTargetField === 'biometric_id' ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 border-emerald-200/50' : 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 border-amber-200/50'}`}>
                          {item.reg_no}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Submit Action */}
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowRegNoModal(false)}
                    className={`flex-1 h-14 font-black rounded-2xl border-2 text-xs uppercase tracking-wider active:scale-95 transition-all ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-600'}`}
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkGenerateRegNo}
                    disabled={isProcessingRegNo}
                    className={`flex-1 h-14 text-white font-black rounded-2xl shadow-xl text-xs uppercase tracking-wider active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50 ${genTargetField === 'biometric_id' ? 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-500/20' : 'bg-[#2563EB] hover:bg-blue-500 shadow-blue-500/20'}`}
                  >
                    {isProcessingRegNo ? <Loader2 className="animate-spin" size={18} /> : <Sparkles size={18} />}
                    {isProcessingRegNo ? (lang === 'bn' ? 'জেনারেট হচ্ছে...' : 'Generating...') : (lang === 'bn' ? 'জেনারেট ও সেভ করুন' : 'Generate & Save')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Warning Box */}
                <div className={`p-5 rounded-2xl border-2 flex items-start gap-4 ${isDark ? 'bg-red-500/10 border-red-500/30 text-red-300' : 'bg-red-50 border-red-200 text-red-700'}`}>
                  <AlertTriangle size={28} className="shrink-0 text-red-500 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-black text-sm">
                      {genTargetField === 'biometric_id'
                        ? (lang === 'bn' ? 'সতর্কতা: বায়োমেট্রিক আইডি মুছুন' : 'Warning: Clear Biometric IDs')
                        : (lang === 'bn' ? 'সতর্কতা: রেজিষ্ট্রেশন নম্বর মুছুন' : 'Warning: Clear Registration Numbers')}
                    </p>
                    <p className="text-xs font-bold leading-relaxed opacity-90">
                      {lang === 'bn'
                        ? `এই প্রক্রিয়া পরিচালনা করলে ${regScope === 'all' ? 'সকল' : selectedClass.class_name} শিক্ষার্থীদের ${genTargetField === 'biometric_id' ? 'বায়োমেট্রিক আইডি' : 'রেজিষ্ট্রেশন নম্বর'} স্থায়ীভাবে মুছে যাবে।`
                        : `This will clear and reset ${genTargetField === 'biometric_id' ? 'Biometric IDs' : 'registration numbers'} for ${regScope === 'all' ? 'all' : selectedClass.class_name} students.`
                      }
                    </p>
                  </div>
                </div>

                {/* Clear Confirm step */}
                {!showClearConfirm ? (
                  <button
                    type="button"
                    onClick={() => setShowClearConfirm(true)}
                    className="w-full h-14 bg-red-600 text-white font-black rounded-2xl shadow-xl shadow-red-500/20 text-xs uppercase tracking-wider active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    <Trash2 size={18} />
                    {genTargetField === 'biometric_id'
                      ? (lang === 'bn' ? 'বায়োমেট্রিক আইডি মুছে ফেলুন' : 'Clear Biometric IDs')
                      : (lang === 'bn' ? 'রেজিষ্ট্রেশন নম্বর মুছে ফেলুন' : 'Clear Registration Numbers')}
                  </button>
                ) : (
                  <div className={`p-4 rounded-2xl border-2 space-y-3 ${isDark ? 'bg-slate-800 border-red-500/40' : 'bg-red-50/50 border-red-200'}`}>
                    <p className="text-xs font-black text-center text-red-600">
                      {lang === 'bn' 
                        ? `আপনি কি নিশ্চিত যে ${genTargetField === 'biometric_id' ? 'বায়োমেট্রিক আইডি' : 'রেজিষ্ট্রেশন নম্বর'} ডিলিট করতে চান?`
                        : `Are you sure you want to delete ${genTargetField === 'biometric_id' ? 'Biometric IDs' : 'registration numbers'}?`}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowClearConfirm(false)}
                        className={`flex-1 h-12 font-black rounded-xl text-xs uppercase transition-all ${isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-200 text-slate-700'}`}
                      >
                        {lang === 'bn' ? 'না, বাতিল' : 'No, Cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkClearRegNo}
                        disabled={isProcessingRegNo}
                        className="flex-1 h-12 bg-red-600 hover:bg-red-700 text-white font-black rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        {isProcessingRegNo ? <Loader2 className="animate-spin" size={16} /> : <Trash2 size={16} />}
                        {lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Yes, Delete'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {showRollReorderModal && createPortal(
        <div
          className="modal-overlay bg-[#080A12]/60 backdrop-blur-3xl animate-in fade-in duration-300"
          onClick={() => { if (!isReorderingRolls) setShowRollReorderModal(false); }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-[2.5rem] p-6 shadow-[0_40px_100px_rgba(37,99,235,0.25)] border animate-in zoom-in-95 duration-300 max-h-[88dvh] flex flex-col ${isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-[#2563EB]/10 text-slate-900'}`}
          >
            {/* Header */}
            <div className={`flex items-center justify-between gap-3 pb-4 border-b shrink-0 ${isDark ? 'border-slate-800' : 'border-slate-200/70'}`}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${isDark ? 'bg-blue-500/15 text-blue-400' : 'bg-blue-50 text-[#2563EB]'}`}>
                  <ListOrdered size={22} strokeWidth={2.5} />
                </div>
                <div className="min-w-0">
                  <h3 className={`text-lg font-black font-noto truncate ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                    {lang === 'bn' ? 'রোল সিরিয়াল ম্যানেজার' : 'Roll Serial Manager'}
                  </h3>
                  <p className={`text-[11px] font-bold font-noto truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {selectedClass.class_name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isReorderingRolls}
                onClick={() => setShowRollReorderModal(false)}
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 ${isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto py-4 space-y-4">
              {/* Part A: Auto-Shift on Delete Setting */}
              <div className={`p-4 rounded-2xl border ${isDark ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200/80'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className={`text-sm font-black font-noto leading-snug ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                      {lang === 'bn' ? 'শিক্ষার্থী ডিলিট করলে অটো রোল সিরিয়াল' : 'Auto-shift rolls on student delete'}
                    </div>
                    <p className={`text-[11px] font-bold font-noto leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {lang === 'bn'
                        ? 'চালু থাকলে মাঝখান থেকে কোনো শিক্ষার্থী মুছলে পরবর্তী রোলগুলো অটোমেটিক উপরে উঠে সিরিয়াল ঠিক হয়ে যাবে (যেমন ৫ বাদ গেলে ৬→৫, ৭→৬...)'
                        : 'When enabled, deleting a student automatically shifts subsequent rolls up to eliminate gaps (e.g., 6→5, 7→6...).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoRollReorderOnDelete}
                    disabled={isSavingAutoRollToggle}
                    onClick={() => handleToggleAutoRollReorder(!autoRollReorderOnDelete)}
                    className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50 ${autoRollReorderOnDelete ? 'bg-emerald-500' : isDark ? 'bg-slate-600' : 'bg-slate-300'}`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${autoRollReorderOnDelete ? 'translate-x-5' : 'translate-x-0.5'}`}
                    />
                  </button>
                </div>
              </div>

              {/* Part B: Instant Manual Re-sequence Preview */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`text-xs font-black font-noto uppercase tracking-wide ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                    {lang === 'bn' ? 'বর্তমান শ্রেণির রোল অবস্থা' : 'Current Class Roll Status'}
                  </h4>
                  <span className={`text-[11px] font-black font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {lang === 'bn'
                      ? `মোট: ${primaryActiveClassStudents.length} জন`
                      : `Total: ${primaryActiveClassStudents.length}`}
                  </span>
                </div>

                {rollReorderChanges.length === 0 ? (
                  <div className={`p-4 rounded-2xl border flex items-center gap-3 ${isDark ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
                    <CheckCircle2 size={20} strokeWidth={2.5} className="shrink-0" />
                    <span className="text-xs font-black font-noto leading-snug">
                      {lang === 'bn'
                        ? 'এই শ্রেণির রোল সিরিয়াল ইতোমধ্যেই ঠিক আছে (কোনো ফাঁকা রোল নেই)।'
                        : 'Roll numbers in this class are already sequential (no gaps).'}
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className={`text-[11px] font-bold font-noto ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
                      {lang === 'bn'
                        ? `নিচের ${rollReorderChanges.length} জন শিক্ষার্থীর রোল পরিবর্তিত হবে:`
                        : `${rollReorderChanges.length} students will be shifted:`}
                    </div>
                    <div className={`max-h-56 overflow-y-auto rounded-2xl border divide-y ${isDark ? 'bg-slate-800/40 border-slate-700 divide-slate-700/60' : 'bg-white border-slate-200 divide-slate-100'}`}>
                      {rollReorderChanges.map((item) => (
                        <div
                          key={item.student.id}
                          className="px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-noto"
                        >
                          <span className={`px-2 py-0.5 rounded-lg font-black shrink-0 tabular-nums ${isDark ? 'bg-blue-500/15 text-blue-300' : 'bg-blue-50 text-[#1D4ED8]'}`}>
                            {lang === 'bn' ? `রোল ${item.oldRoll} → ${item.newRoll}` : `${item.oldRoll} → ${item.newRoll}`}
                          </span>
                          <span className={`font-bold truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                            — {item.student.student_name}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer Actions */}
            <div className={`pt-3 border-t flex items-center gap-2.5 shrink-0 ${isDark ? 'border-slate-800' : 'border-slate-200/70'}`}>
              <button
                type="button"
                disabled={isReorderingRolls}
                onClick={() => setShowRollReorderModal(false)}
                className={`h-12 px-5 rounded-2xl font-black font-noto text-xs transition-all active:scale-95 disabled:opacity-50 ${isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
              {rollReorderChanges.length > 0 && (
                <button
                  type="button"
                  disabled={isReorderingRolls}
                  onClick={handleCompactRollNumbers}
                  className="flex-1 h-12 px-4 rounded-2xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white font-black font-noto text-xs shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-60"
                >
                  {isReorderingRolls ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>{lang === 'bn' ? 'ঠিক করা হচ্ছে...' : 'Re-ordering...'}</span>
                    </>
                  ) : (
                    <span>{lang === 'bn' ? 'এখনই রোল সিরিয়াল ঠিক করুন' : 'Compact Roll Numbers Now'}</span>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {statusModal.show && createPortal(
        <div className="modal-overlay bg-[#080A12]/60 backdrop-blur-3xl animate-in fade-in duration-500">
          <div className={`w-full max-w-sm rounded-[3rem] p-10 text-center shadow-[0_50px_120px_rgba(37,99,235,0.2)] border animate-in zoom-in-95 duration-500 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-[#2563EB]/10'}`}>
             <div className={`w-24 h-24 rounded-full flex items-center justify-center mx-auto border-8 mb-6 relative ${statusModal.type === 'success' ? (isDark ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-emerald-50 text-emerald-500 border-emerald-100') : statusModal.type === 'balance' ? (isDark ? 'bg-orange-500/10 text-orange-400 border-orange-500/20' : 'bg-orange-50 text-orange-500 border-orange-100') : (isDark ? 'bg-red-500/10 text-red-400 border-red-500/20' : 'bg-red-50 text-red-500 border-red-100')}`}>
                <div className="absolute inset-0 blur-2xl opacity-20 bg-current animate-pulse" />
                {statusModal.type === 'success' ? <CheckCircle2 size={56} strokeWidth={2.5} /> : statusModal.type === 'balance' ? <Zap size={56} strokeWidth={2.5} /> : <AlertCircle size={56} strokeWidth={2.5} />}
             </div>
             <h3 className={`text-2xl font-black font-noto tracking-tight ${isDark ? 'text-slate-100' : 'text-[#1E3A8A]'}`}>{statusModal.title}</h3>
             <p className="text-[13px] font-bold text-slate-400 mt-3 font-noto px-4 leading-relaxed">{statusModal.message}</p>
             <button 
               onClick={() => setStatusModal({ ...statusModal, show: false })} 
               className="w-full h-16 bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white font-black rounded-full shadow-2xl shadow-[#2563EB]/30 mt-10 text-base uppercase tracking-[0.2em] active:scale-95 transition-all border border-white/10"
             >
               {lang === 'bn' ? 'ঠিক আছে' : 'Continue'}
             </button>
          </div>
        </div>,
        document.body
      )}
      {isMainAccountAdmin && childBranches.length > 0 && effectiveInstitutionId && (
        <BranchStudentTransferModal
          isOpen={showBranchTransferModal}
          onClose={() => setShowBranchTransferModal(false)}
          mainCampusId={effectiveInstitutionId}
          mainCampusName={madrasah?.name || (lang === 'bn' ? 'মেইন ক্যাম্পাস' : 'Main Campus')}
          childBranches={childBranches}
          initialSourceClassId={selectedClass.id}
          initialSelectedStudentIds={isSelectionMode ? Array.from(selectedIds) : []}
          isDark={isDark}
          lang={lang}
          onTransferComplete={handleBranchTransferComplete}
        />
      )}
    </div>
  );
};

export default Students;
