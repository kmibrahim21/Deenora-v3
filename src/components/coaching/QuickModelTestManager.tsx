import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  ArrowLeft,
  Save,
  Trash2,
  Send,
  Share2,
  Printer,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trophy,
  Users,
  Award,
  TrendingUp,
  X,
  Copy,
  Check,
  Calendar,
  BookOpen,
  Search,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import jsPDF from 'jspdf';
import { toPng } from 'html-to-image';
import { supabase, smsApi } from 'supabase';
import {
  Class,
  CoachingQuickTest,
  CoachingQuickTestMark,
  Institution,
  Language,
  Profile,
  Student,
  UserRole,
} from 'types';
import {
  fetchBatchStudentIdsWithExtras,
  formatFullCoachingDate,
  getTodayIsoDate,
  isCoachingInstitution,
  parseNumericInput,
  toBengaliDigits,
  toEnglishDigits,
} from 'utils/coachingHelper';
import { openWhatsAppChooser } from 'utils/whatsapp';
import { saveJsPdf } from 'utils/fileDownloader';

interface QuickModelTestManagerProps {
  lang: Language;
  madrasah: Institution | null;
  activeYear?: any;
  readOnly?: boolean;
  onBack?: () => void;
  profile?: Profile | null;
  role?: UserRole;
  autoOpenCreate?: boolean;
}

const FULL_MARK_PRESETS = [20, 30, 50, 100] as const;

const formatRankLabel = (rank: number, lang: Language): string => {
  if (lang === 'en') {
    const mod100 = rank % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${rank}th`;
    const mod10 = rank % 10;
    if (mod10 === 1) return `${rank}st`;
    if (mod10 === 2) return `${rank}nd`;
    if (mod10 === 3) return `${rank}rd`;
    return `${rank}th`;
  }
  if (rank === 1) return '১ম';
  if (rank === 2) return '২য়';
  if (rank === 3) return '৩য়';
  if (rank === 4) return '৪র্থ';
  if (rank === 5) return '৫ম';
  if (rank === 6) return '৬ষ্ঠ';
  if (rank === 7) return '৭ম';
  if (rank === 8) return '৮ম';
  if (rank === 9) return '৯ম';
  if (rank === 10) return '১০ম';
  return `${toBengaliDigits(rank)}তম`;
};

const formatMarkValue = (val: number | null | undefined, lang: Language): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const rounded = Math.round(val * 100) / 100;
  return lang === 'bn' ? toBengaliDigits(rounded) : String(rounded);
};

export const QuickModelTestManager: React.FC<QuickModelTestManagerProps> = ({
  lang,
  madrasah,
  activeYear,
  readOnly = false,
  onBack,
  profile,
  role,
  autoOpenCreate = false,
}) => {
  const isCoaching = isCoachingInstitution(madrasah);
  const isDark = madrasah?.theme === 'dark';
  const institutionId = madrasah?.id || '';

  const isAdmin =
    role === 'madrasah_admin' || role === 'super_admin' || role === 'manager' || !role;
  const canSendSMS = !readOnly && (isAdmin || Boolean(profile?.permissions?.can_send_sms));

  const [classes, setClasses] = useState<Class[]>([]);
  const [tests, setTests] = useState<CoachingQuickTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [batchFilter, setBatchFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Active test mark entry state
  const [activeTest, setActiveTest] = useState<CoachingQuickTest | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [draftMarks, setDraftMarks] = useState<Record<string, CoachingQuickTestMark>>({});
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);

  // Create modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [formClassId, setFormClassId] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formSubject, setFormSubject] = useState('');
  const [formDate, setFormDate] = useState(getTodayIsoDate());
  const [formFullMarks, setFormFullMarks] = useState('50');
  const [formPassMarks, setFormPassMarks] = useState('');
  const [creatingTest, setCreatingTest] = useState(false);
  const [formError, setFormError] = useState('');

  // Delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<CoachingQuickTest | null>(null);
  const [deleting, setDeleting] = useState(false);

  // SMS modal
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [includeAbsentsSms, setIncludeAbsentsSms] = useState(false);
  const [sendingSms, setSendingSms] = useState(false);
  const [smsProgress, setSmsProgress] = useState({ sent: 0, failed: 0, total: 0 });
  const [smsBalance, setSmsBalance] = useState<number | null>(null);

  // WhatsApp share modal
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareTopOnly, setShareTopOnly] = useState(true);
  const [sharePhone, setSharePhone] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);

  // PDF export
  const [exportingPdf, setExportingPdf] = useState(false);
  const pdfSheetRef = useRef<HTMLDivElement | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const markInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const classMap = useMemo(() => {
    const map: Record<string, Class> = {};
    classes.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [classes]);

  const fetchInitialData = useCallback(async () => {
    if (!institutionId || !isCoaching) return;
    setLoading(true);
    try {
      const [clsRes, testRes] = await Promise.all([
        supabase
          .from('classes')
          .select('*')
          .eq('institution_id', institutionId)
          .order('sort_order', { ascending: true }),
        supabase
          .from('coaching_quick_tests')
          .select('*')
          .eq('institution_id', institutionId)
          .order('test_date', { ascending: false })
          .order('created_at', { ascending: false }),
      ]);

      if (!clsRes.error && Array.isArray(clsRes.data)) {
        setClasses(clsRes.data as Class[]);
      }
      if (!testRes.error && Array.isArray(testRes.data)) {
        setTests(testRes.data as CoachingQuickTest[]);
      }
    } catch (err: any) {
      console.error('Failed loading quick model tests:', err);
      showToast('error', lang === 'bn' ? 'তথ্য লোড করতে সমস্যা হয়েছে' : 'Failed to load tests');
    } finally {
      setLoading(false);
    }
  }, [institutionId, isCoaching, lang, showToast]);

  useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  useEffect(() => {
    if (autoOpenCreate && !readOnly && classes.length > 0 && !activeTest) {
      setFormClassId((prev) => prev || classes[0].id);
      setShowCreateModal(true);
    }
  }, [autoOpenCreate, readOnly, classes, activeTest]);

  const [extraBatchStudentIds, setExtraBatchStudentIds] = useState<Set<string>>(new Set());

  const loadStudentsForTest = useCallback(
    async (test: CoachingQuickTest) => {
      if (!institutionId) return;
      setLoadingStudents(true);
      try {
        const [{ data, error }, extraIds] = await Promise.all([
          supabase
            .from('students')
            .select('*')
            .eq('institution_id', institutionId)
            .eq('class_id', test.class_id)
            .eq('status', 'active')
            .order('roll', { ascending: true }),
          fetchBatchStudentIdsWithExtras(institutionId, test.class_id),
        ]);

        if (error) throw error;
        const studentMap = new Map<string, Student>();
        ((data || []) as Student[]).forEach((s) => {
          if (s?.id) studentMap.set(s.id, s);
        });

        const extraIdSet = new Set<string>();
        const missingExtraIds = extraIds.filter((id) => !studentMap.has(id));
        if (missingExtraIds.length > 0) {
          const { data: extraRows } = await supabase
            .from('students')
            .select('*')
            .eq('institution_id', institutionId)
            .in('id', missingExtraIds)
            .eq('status', 'active');
          ((extraRows || []) as Student[]).forEach((s) => {
            if (s?.id && !studentMap.has(s.id)) {
              studentMap.set(s.id, s);
              extraIdSet.add(s.id);
            }
          });
        }
        setExtraBatchStudentIds(extraIdSet);

        const list = Array.from(studentMap.values());
        list.sort((a, b) => (Number(a.roll) || 99999) - (Number(b.roll) || 99999));
        setStudents(list);

        const existingMarks = (test.marks_json || {}) as Record<string, CoachingQuickTestMark>;
        const cleanMarks: Record<string, CoachingQuickTestMark> = {};
        const cleanRaw: Record<string, string> = {};
        list.forEach((s) => {
          const m = existingMarks[s.id];
          if (m) {
            cleanMarks[s.id] = {
              obtained: Number(m.obtained) || 0,
              absent: Boolean(m.absent),
            };
            cleanRaw[s.id] = m.absent ? '' : String(Number(m.obtained) || 0);
          } else {
            cleanRaw[s.id] = '';
          }
        });
        setDraftMarks(cleanMarks);
        setRawInputs(cleanRaw);
        setIsDirty(false);
      } catch (err) {
        console.error('Failed loading batch students:', err);
        showToast(
          'error',
          lang === 'bn' ? 'শিক্ষার্থীদের তালিকা লোড হয়নি' : 'Failed to load students'
        );
      } finally {
        setLoadingStudents(false);
      }
    },
    [institutionId, lang, showToast]
  );

  const openTest = (test: CoachingQuickTest) => {
    setActiveTest(test);
    loadStudentsForTest(test);
  };

  const openCreateModal = () => {
    setFormClassId(batchFilter !== 'all' ? batchFilter : classes[0]?.id || '');
    setFormTitle('');
    setFormSubject('');
    setFormDate(getTodayIsoDate());
    setFormFullMarks('50');
    setFormPassMarks('');
    setFormError('');
    setShowCreateModal(true);
  };

  const handleCreateTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !institutionId) return;

    const fullMarksNum = parseNumericInput(formFullMarks);
    const passMarksNum = formPassMarks.trim() ? parseNumericInput(formPassMarks) : null;

    if (!formClassId) {
      setFormError(lang === 'bn' ? 'একটি ব্যাচ নির্বাচন করুন' : 'Please select a batch');
      return;
    }
    if (!formTitle.trim()) {
      setFormError(lang === 'bn' ? 'টেস্টের নাম লিখুন' : 'Please enter test title');
      return;
    }
    if (!formSubject.trim()) {
      setFormError(lang === 'bn' ? 'বিষয়ের নাম লিখুন' : 'Please enter subject name');
      return;
    }
    if (!fullMarksNum || fullMarksNum <= 0) {
      setFormError(lang === 'bn' ? 'সঠিক পূর্ণমান দিন' : 'Enter valid full marks');
      return;
    }
    if (passMarksNum !== null && passMarksNum > fullMarksNum) {
      setFormError(
        lang === 'bn' ? 'পাস মার্ক পূর্ণমানের বেশি হতে পারবে না' : 'Pass marks cannot exceed full marks'
      );
      return;
    }

    setCreatingTest(true);
    setFormError('');
    try {
      const payload: Partial<CoachingQuickTest> = {
        institution_id: institutionId,
        academic_year_id: activeYear?.id || null,
        class_id: formClassId,
        test_title: formTitle.trim(),
        subject_name: formSubject.trim(),
        test_date: formDate || getTodayIsoDate(),
        full_marks: fullMarksNum,
        pass_marks: passMarksNum,
        marks_json: {},
      };

      const { data, error } = await supabase
        .from('coaching_quick_tests')
        .insert([payload])
        .select('*')
        .single();

      if (error) throw error;

      const created = data as CoachingQuickTest;
      setTests((prev) => [created, ...prev]);
      setShowCreateModal(false);
      showToast(
        'success',
        lang === 'bn' ? 'কুইক মডেল টেস্ট তৈরি হয়েছে! এখন নম্বর দিন।' : 'Quick test created!'
      );
      openTest(created);
    } catch (err: any) {
      console.error('Create quick test error:', err);
      setFormError(
        err?.message || (lang === 'bn' ? 'টেস্ট তৈরি করা যায়নি' : 'Failed to create test')
      );
    } finally {
      setCreatingTest(false);
    }
  };

  const handleMarkChange = (studentId: string, val: string) => {
    if (!activeTest || readOnly) return;
    const normalized = toEnglishDigits(val).replace(/[^0-9.]/g, '');
    setIsDirty(true);

    if (normalized === '') {
      setRawInputs((prev) => ({ ...prev, [studentId]: '' }));
      setDraftMarks((prev) => {
        const next = { ...prev };
        delete next[studentId];
        return next;
      });
      return;
    }

    const parsed = parseFloat(normalized);
    if (Number.isNaN(parsed)) return;

    const clamped = Math.min(Math.max(parsed, 0), Number(activeTest.full_marks) || 100);
    const displayVal = parsed > activeTest.full_marks ? String(clamped) : normalized;
    setRawInputs((prev) => ({ ...prev, [studentId]: displayVal }));
    setDraftMarks((prev) => ({
      ...prev,
      [studentId]: { obtained: Math.round(clamped * 100) / 100, absent: false },
    }));
  };

  const handleToggleAbsent = (studentId: string) => {
    if (readOnly) return;
    setIsDirty(true);
    setDraftMarks((prev) => {
      const current = prev[studentId];
      if (current?.absent) {
        const next = { ...prev };
        delete next[studentId];
        return next;
      }
      return {
        ...prev,
        [studentId]: { obtained: 0, absent: true },
      };
    });
    setRawInputs((prev) => ({ ...prev, [studentId]: '' }));
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, currentIdx: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      for (let i = currentIdx + 1; i < students.length; i++) {
        const st = students[i];
        if (!draftMarks[st.id]?.absent) {
          markInputRefs.current[st.id]?.focus();
          markInputRefs.current[st.id]?.select();
          break;
        }
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      for (let i = currentIdx - 1; i >= 0; i--) {
        const st = students[i];
        if (!draftMarks[st.id]?.absent) {
          markInputRefs.current[st.id]?.focus();
          markInputRefs.current[st.id]?.select();
          break;
        }
      }
    }
  };

  const saveMarksToDb = async (): Promise<boolean> => {
    if (!activeTest || readOnly) return false;
    setSavingMarks(true);
    try {
      const payloadMarks: Record<string, CoachingQuickTestMark> = {};
      Object.entries(draftMarks).forEach(([sid, entry]) => {
        if (entry?.absent) {
          payloadMarks[sid] = { obtained: 0, absent: true };
        } else if (entry && Number.isFinite(entry.obtained)) {
          const clamped = Math.min(
            Math.max(Number(entry.obtained), 0),
            Number(activeTest.full_marks) || 100
          );
          payloadMarks[sid] = { obtained: Math.round(clamped * 100) / 100, absent: false };
        }
      });

      const { error } = await supabase
        .from('coaching_quick_tests')
        .update({ marks_json: payloadMarks })
        .eq('id', activeTest.id)
        .eq('institution_id', institutionId);

      if (error) throw error;

      const updatedTest = { ...activeTest, marks_json: payloadMarks };
      setActiveTest(updatedTest);
      setTests((prev) => prev.map((t) => (t.id === updatedTest.id ? updatedTest : t)));
      setIsDirty(false);
      showToast('success', lang === 'bn' ? 'নম্বর সফলভাবে সংরক্ষিত হয়েছে' : 'Marks saved');
      return true;
    } catch (err: any) {
      console.error('Save quick test marks error:', err);
      showToast('error', lang === 'bn' ? 'নম্বর সংরক্ষণ করা যায়নি' : 'Failed to save marks');
      return false;
    } finally {
      setSavingMarks(false);
    }
  };

  // Live merit ranking (standard competition ranking: ties share same rank)
  const rankingData = useMemo(() => {
    const rankMap: Record<string, number> = {};
    const scored: { student: Student; obtained: number }[] = [];
    let absentCount = 0;

    students.forEach((s) => {
      const entry = draftMarks[s.id];
      if (!entry) return;
      if (entry.absent) {
        absentCount++;
      } else if (Number.isFinite(entry.obtained)) {
        scored.push({ student: s, obtained: Number(entry.obtained) });
      }
    });

    scored.sort((a, b) => {
      if (b.obtained !== a.obtained) return b.obtained - a.obtained;
      return (Number(a.student.roll) || 99999) - (Number(b.student.roll) || 99999);
    });

    let currentRank = 0;
    let lastScore: number | null = null;
    scored.forEach((item, idx) => {
      if (lastScore === null || item.obtained < lastScore) {
        currentRank = idx + 1;
        lastScore = item.obtained;
      }
      rankMap[item.student.id] = currentRank;
    });

    const highest = scored.length > 0 ? scored[0].obtained : 0;
    const sum = scored.reduce((acc, item) => acc + item.obtained, 0);
    const average = scored.length > 0 ? Math.round((sum / scored.length) * 100) / 100 : 0;
    const passMarks = activeTest?.pass_marks ?? null;
    const passCount =
      passMarks !== null ? scored.filter((item) => item.obtained >= passMarks).length : 0;
    const failCount =
      passMarks !== null ? scored.filter((item) => item.obtained < passMarks).length : 0;

    return {
      rankMap,
      scored,
      presentCount: scored.length,
      absentCount,
      highest,
      average,
      passCount,
      failCount,
    };
  }, [students, draftMarks, activeTest?.pass_marks]);

  const buildSmsText = useCallback(
    (student: Student, entry: CoachingQuickTestMark, rank?: number) => {
      if (!activeTest) return '';
      const instName = madrasah?.name || 'Coaching Center';
      if (entry.absent) {
        return `${instName}\n${student.student_name} আজকের ${activeTest.subject_name} মডেল টেস্টে অনুপস্থিত ছিল।`;
      }
      const rankStr = rank ? formatRankLabel(rank, 'bn') : '-';
      const obtainedStr = formatMarkValue(entry.obtained, 'bn');
      const fullStr = formatMarkValue(activeTest.full_marks, 'bn');
      return `${instName}\n${student.student_name} ${activeTest.subject_name} টেস্টে ${fullStr}-এ ${obtainedStr} পেয়েছে (মেধাস্থান: ${rankStr})।`;
    },
    [activeTest, madrasah?.name]
  );

  const openSmsModal = async () => {
    if (!canSendSMS || !activeTest) return;
    setShowSmsModal(true);
    setSmsProgress({ sent: 0, failed: 0, total: 0 });
    try {
      const { data } = await supabase
        .from('institutions')
        .select('sms_balance')
        .eq('id', institutionId)
        .maybeSingle();
      setSmsBalance(typeof data?.sms_balance === 'number' ? data.sms_balance : 0);
    } catch {
      setSmsBalance(null);
    }
  };

  const smsRecipients = useMemo(() => {
    return students.filter((s) => {
      const entry = draftMarks[s.id];
      if (!entry) return false;
      if (!s.guardian_phone || !s.guardian_phone.trim()) return false;
      if (entry.absent) return includeAbsentsSms;
      return true;
    });
  }, [students, draftMarks, includeAbsentsSms]);

  const handleSendResultSms = async () => {
    if (!activeTest || !institutionId || smsRecipients.length === 0 || sendingSms) return;

    if (isDirty) {
      const saved = await saveMarksToDb();
      if (!saved) return;
    }

    setSendingSms(true);
    let sent = 0;
    let failed = 0;
    setSmsProgress({ sent: 0, failed: 0, total: smsRecipients.length });

    let stoppedDueToBalance = false;
    for (const student of smsRecipients) {
      const entry = draftMarks[student.id];
      if (!entry) continue;
      const rank = rankingData.rankMap[student.id];
      const message = buildSmsText(student, entry, rank);
      try {
        await smsApi.sendBulk(institutionId, [student], message);
        sent++;
      } catch (err: any) {
        failed++;
        const msg = String(err?.message || '');
        if (msg.includes('পর্যাপ্ত নয়') || msg.toLowerCase().includes('insufficient')) {
          stoppedDueToBalance = true;
          showToast('error', msg);
          break;
        }
      }
      setSmsProgress({ sent, failed, total: smsRecipients.length });
    }

    if (sent > 0) {
      const nowIso = new Date().toISOString();
      await supabase
        .from('coaching_quick_tests')
        .update({ sms_sent_at: nowIso })
        .eq('id', activeTest.id)
        .eq('institution_id', institutionId);

      const updated = { ...activeTest, sms_sent_at: nowIso };
      setActiveTest(updated);
      setTests((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    }

    setSendingSms(false);
    if (!stoppedDueToBalance) {
      if (sent > 0 && failed === 0) {
        showToast(
          'success',
          lang === 'bn'
            ? `${toBengaliDigits(sent)} জন অভিভাবককে রেজাল্ট SMS পাঠানো হয়েছে ✅`
            : `Sent result SMS to ${sent} guardians`
        );
        setShowSmsModal(false);
      } else if (sent > 0) {
        showToast(
          'success',
          lang === 'bn'
            ? `${toBengaliDigits(sent)}টি পাঠানো হয়েছে, ${toBengaliDigits(failed)}টি ব্যর্থ হয়েছে`
            : `Sent ${sent}, failed ${failed}`
        );
      } else {
        showToast(
          'error',
          lang === 'bn' ? 'কোনো SMS পাঠানো যায়নি। ব্যালেন্স ও নম্বর চেক করুন।' : 'Failed to send SMS'
        );
      }
    }
  };

  const meritShareSummary = useMemo(() => {
    if (!activeTest) return '';
    const batchName = classMap[activeTest.class_id]?.class_name || '';
    const list = shareTopOnly ? rankingData.scored.slice(0, 10) : rankingData.scored;
    const lines = [
      `🏆 *${madrasah?.name || 'Coaching Center'}*`,
      `📝 ${activeTest.test_title} (${activeTest.subject_name})`,
      batchName ? `📚 ব্যাচ: ${batchName}` : '',
      `📅 তারিখ: ${formatFullCoachingDate(activeTest.test_date, 'bn')} | পূর্ণমান: ${formatMarkValue(activeTest.full_marks, 'bn')}`,
      `👥 পরীক্ষার্থী: ${toBengaliDigits(rankingData.presentCount)} | সর্বোচ্চ: ${formatMarkValue(rankingData.highest, 'bn')} | গড়: ${formatMarkValue(rankingData.average, 'bn')}`,
      '',
      shareTopOnly && rankingData.scored.length > 10 ? '🌟 *সেরা ১০ মেধা তালিকা:*' : '🌟 *মেধা তালিকা:*',
      ...list.map((item) => {
        const rank = rankingData.rankMap[item.student.id] || 0;
        const badge = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '▪️';
        return `${badge} ${formatRankLabel(rank, 'bn')} - ${item.student.student_name} (রোল ${toBengaliDigits(item.student.roll || '-')}) : ${formatMarkValue(item.obtained, 'bn')}/${formatMarkValue(activeTest.full_marks, 'bn')}`;
      }),
    ].filter(Boolean);
    return lines.join('\n');
  }, [activeTest, classMap, madrasah?.name, rankingData, shareTopOnly]);

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(meritShareSummary);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
      showToast('success', lang === 'bn' ? 'মেধা তালিকা কপি হয়েছে!' : 'Copied to clipboard');
    } catch {
      showToast('error', lang === 'bn' ? 'কপি করা যায়নি' : 'Failed to copy');
    }
  };

  const handleExportPdf = async () => {
    if (!activeTest || !pdfSheetRef.current || exportingPdf) return;
    setExportingPdf(true);
    try {
      const node = pdfSheetRef.current;
      const dataUrl = await toPng(node, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#ffffff',
      });
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const imgProps = pdf.getImageProperties(dataUrl);
      const pdfImgHeight = (imgProps.height * pageWidth) / imgProps.width;

      let heightLeft = pdfImgHeight;
      let position = 0;

      pdf.addImage(dataUrl, 'PNG', 0, position, pageWidth, pdfImgHeight);
      heightLeft -= pageHeight;

      while (heightLeft > 0) {
        position = heightLeft - pdfImgHeight;
        pdf.addPage();
        pdf.addImage(dataUrl, 'PNG', 0, position, pageWidth, pdfImgHeight);
        heightLeft -= pageHeight;
      }

      const safeName = (activeTest.test_title || 'quick-model-test').replace(/[^\w\u0980-\u09FF-]+/g, '_');
      await saveJsPdf(pdf, `${safeName}_merit_list.pdf`);
      showToast('success', lang === 'bn' ? 'PDF ডাউনলোড হয়েছে!' : 'PDF downloaded!');
    } catch (err) {
      console.error('Merit PDF export failed:', err);
      showToast('error', lang === 'bn' ? 'PDF তৈরি করতে সমস্যা হয়েছে' : 'Failed to generate PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDeleteTest = async () => {
    if (!deleteTarget || readOnly) return;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from('coaching_quick_tests')
        .delete()
        .eq('id', deleteTarget.id)
        .eq('institution_id', institutionId);
      if (error) throw error;
      setTests((prev) => prev.filter((t) => t.id !== deleteTarget.id));
      if (activeTest?.id === deleteTarget.id) {
        setActiveTest(null);
      }
      setDeleteTarget(null);
      showToast('success', lang === 'bn' ? 'টেস্ট মুছে ফেলা হয়েছে' : 'Test deleted');
    } catch (err) {
      console.error('Delete test error:', err);
      showToast('error', lang === 'bn' ? 'মুছে ফেলা যায়নি' : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const filteredTests = useMemo(() => {
    return tests.filter((t) => {
      if (batchFilter !== 'all' && t.class_id !== batchFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const bName = (classMap[t.class_id]?.class_name || '').toLowerCase();
        return (
          t.test_title.toLowerCase().includes(q) ||
          t.subject_name.toLowerCase().includes(q) ||
          bName.includes(q)
        );
      }
      return true;
    });
  }, [tests, batchFilter, searchQuery, classMap]);

  if (!isCoaching) return null;

  // ==========================
  // MARK ENTRY & MERIT VIEW
  // ==========================
  if (activeTest) {
    const batchName = classMap[activeTest.class_id]?.class_name || '';
    return (
      <div className="space-y-4 pb-24 font-noto animate-in fade-in duration-300">
        {toast && (
          <div
            className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[120] px-5 py-3 rounded-2xl shadow-2xl text-sm font-black flex items-center gap-2 border ${
              toast.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-400'
                : 'bg-rose-600 text-white border-rose-400'
            }`}
          >
            {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
            <span>{toast.message}</span>
          </div>
        )}

        {/* Header */}
        <div className="relative overflow-hidden rounded-[2rem] p-5 bg-gradient-to-br from-indigo-600 via-blue-600 to-cyan-600 text-white shadow-xl border border-white/20">
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveTest(null)}
                  className="w-11 h-11 rounded-2xl bg-white/20 hover:bg-white/30 backdrop-blur border border-white/30 flex items-center justify-center shrink-0 active:scale-95 transition"
                >
                  <ArrowLeft size={20} strokeWidth={2.5} />
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg sm:text-xl font-black truncate">
                      {activeTest.test_title}
                    </h2>
                    {activeTest.sms_sent_at && (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-400/25 border border-emerald-200/40 text-emerald-50 text-[10px] font-black">
                        {lang === 'bn' ? 'SMS পাঠানো হয়েছে ✅' : 'SMS Sent ✅'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-white/85 mt-0.5">
                    {activeTest.subject_name} • {batchName} •{' '}
                    {formatFullCoachingDate(activeTest.test_date, lang)} •{' '}
                    {lang === 'bn' ? 'পূর্ণমান' : 'Full'}:{' '}
                    {formatMarkValue(activeTest.full_marks, lang)}
                    {activeTest.pass_marks != null
                      ? ` | ${lang === 'bn' ? 'পাস' : 'Pass'}: ${formatMarkValue(activeTest.pass_marks, lang)}`
                      : ''}
                  </p>
                </div>
              </div>
              {isDirty && !readOnly && (
                <span className="px-2.5 py-1 rounded-xl bg-amber-400 text-slate-900 text-[10px] font-black shrink-0">
                  {lang === 'bn' ? 'অসংরক্ষিত' : 'Unsaved'}
                </span>
              )}
            </div>

            {/* Action bar */}
            <div className="flex flex-wrap items-center gap-2">
              {!readOnly && (
                <button
                  type="button"
                  onClick={saveMarksToDb}
                  disabled={savingMarks}
                  className="px-4 py-2.5 rounded-2xl bg-white text-indigo-700 hover:bg-indigo-50 text-xs sm:text-sm font-black flex items-center gap-2 shadow-md active:scale-95 transition disabled:opacity-60"
                >
                  {savingMarks ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  <span>{lang === 'bn' ? 'নম্বর সংরক্ষণ' : 'Save Marks'}</span>
                </button>
              )}

              {canSendSMS && (
                <button
                  type="button"
                  onClick={openSmsModal}
                  className="px-4 py-2.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-black flex items-center gap-2 shadow-md active:scale-95 transition"
                >
                  <Send size={15} />
                  <span>
                    {lang === 'bn' ? 'অভিভাবকদের রেজাল্ট SMS পাঠান' : 'Send Result SMS'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowShareModal(true)}
                className="px-4 py-2.5 rounded-2xl bg-white/20 hover:bg-white/30 border border-white/30 text-white text-xs sm:text-sm font-black flex items-center gap-2 active:scale-95 transition"
              >
                <Share2 size={15} />
                <span>{lang === 'bn' ? 'WhatsApp শেয়ার' : 'WhatsApp Share'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf || rankingData.scored.length === 0}
                className="px-4 py-2.5 rounded-2xl bg-white/20 hover:bg-white/30 border border-white/30 text-white text-xs sm:text-sm font-black flex items-center gap-2 active:scale-95 transition disabled:opacity-50"
              >
                {exportingPdf ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
                <span>{lang === 'bn' ? 'PDF / প্রিন্ট' : 'PDF / Print'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Live Stats Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div
            className={`p-4 rounded-2xl border ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
            }`}
          >
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 text-[11px] font-black">
              <Users size={15} />
              <span>{lang === 'bn' ? 'মোট পরীক্ষার্থী' : 'Examinees'}</span>
            </div>
            <p className={`text-xl font-black mt-1 ${isDark ? 'text-white' : 'text-slate-800'}`}>
              {lang === 'bn'
                ? `${toBengaliDigits(rankingData.presentCount)}/${toBengaliDigits(students.length)}`
                : `${rankingData.presentCount}/${students.length}`}
            </p>
            {rankingData.absentCount > 0 && (
              <p className="text-[10px] font-bold text-rose-500 mt-0.5">
                {lang === 'bn'
                  ? `অনুপস্থিত: ${toBengaliDigits(rankingData.absentCount)}`
                  : `Absent: ${rankingData.absentCount}`}
              </p>
            )}
          </div>

          <div
            className={`p-4 rounded-2xl border ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
            }`}
          >
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-[11px] font-black">
              <Trophy size={15} />
              <span>{lang === 'bn' ? 'সর্বোচ্চ নম্বর' : 'Highest'}</span>
            </div>
            <p className={`text-xl font-black mt-1 ${isDark ? 'text-white' : 'text-slate-800'}`}>
              {formatMarkValue(rankingData.highest, lang)}
              <span className="text-xs font-bold text-slate-400 ml-1">
                /{formatMarkValue(activeTest.full_marks, lang)}
              </span>
            </p>
          </div>

          <div
            className={`p-4 rounded-2xl border ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
            }`}
          >
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 text-[11px] font-black">
              <TrendingUp size={15} />
              <span>{lang === 'bn' ? 'গড় নম্বর' : 'Average'}</span>
            </div>
            <p className={`text-xl font-black mt-1 ${isDark ? 'text-white' : 'text-slate-800'}`}>
              {formatMarkValue(rankingData.average, lang)}
            </p>
          </div>

          <div
            className={`p-4 rounded-2xl border ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80 shadow-sm'
            }`}
          >
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-[11px] font-black">
              <Award size={15} />
              <span>{lang === 'bn' ? 'পাস / ফেল' : 'Pass / Fail'}</span>
            </div>
            {activeTest.pass_marks != null ? (
              <p className="text-xl font-black mt-1">
                <span className="text-emerald-600 dark:text-emerald-400">
                  {lang === 'bn' ? toBengaliDigits(rankingData.passCount) : rankingData.passCount}
                </span>
                <span className="text-slate-400 mx-1">/</span>
                <span className="text-rose-500">
                  {lang === 'bn' ? toBengaliDigits(rankingData.failCount) : rankingData.failCount}
                </span>
              </p>
            ) : (
              <p className="text-xs font-bold text-slate-400 mt-2">
                {lang === 'bn' ? 'পাস মার্ক দেওয়া হয়নি' : 'No pass mark set'}
              </p>
            )}
          </div>
        </div>

        {/* Fast Roll-by-Roll Entry List */}
        <div
          className={`rounded-[1.75rem] border overflow-hidden ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          {loadingStudents ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="animate-spin text-indigo-500" size={28} />
              <span className="text-sm font-bold">
                {lang === 'bn' ? 'শিক্ষার্থীদের তালিকা লোড হচ্ছে...' : 'Loading students...'}
              </span>
            </div>
          ) : students.length === 0 ? (
            <div className="py-16 text-center px-6">
              <Users size={42} className="mx-auto text-slate-300 mb-3" />
              <p className={`text-sm font-black ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                {lang === 'bn'
                  ? 'এই ব্যাচে কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি'
                  : 'No active students found in this batch'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-700/70">
              {/* Desktop header */}
              <div
                className={`hidden sm:grid sm:grid-cols-12 gap-3 px-5 py-3 text-[11px] font-black uppercase tracking-wider ${
                  isDark ? 'bg-slate-900/50 text-slate-400' : 'bg-slate-50 text-slate-500'
                }`}
              >
                <div className="col-span-1">{lang === 'bn' ? 'রোল' : 'Roll'}</div>
                <div className="col-span-4">{lang === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name'}</div>
                <div className="col-span-3">{lang === 'bn' ? 'প্রাপ্ত নম্বর' : 'Marks'}</div>
                <div className="col-span-2 text-center">{lang === 'bn' ? 'অবস্থা' : 'Status'}</div>
                <div className="col-span-2 text-right">{lang === 'bn' ? 'মেধাস্থান' : 'Rank'}</div>
              </div>

              {students.map((student, idx) => {
                const entry = draftMarks[student.id];
                const isAbsent = Boolean(entry?.absent);
                const rank = !isAbsent && entry ? rankingData.rankMap[student.id] : undefined;
                const isPass =
                  !isAbsent &&
                  entry &&
                  activeTest.pass_marks != null &&
                  entry.obtained >= activeTest.pass_marks;
                const isFail =
                  !isAbsent &&
                  entry &&
                  activeTest.pass_marks != null &&
                  entry.obtained < activeTest.pass_marks;

                return (
                  <div
                    key={student.id}
                    className={`grid grid-cols-1 sm:grid-cols-12 gap-3 items-center px-4 sm:px-5 py-3.5 transition ${
                      isAbsent
                        ? isDark
                          ? 'bg-rose-950/20'
                          : 'bg-rose-50/40'
                        : isDark
                          ? 'hover:bg-slate-700/40'
                          : 'hover:bg-slate-50/70'
                    }`}
                  >
                    {/* Roll + Name (mobile grouped) */}
                    <div className="sm:col-span-5 flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-black shrink-0 ${
                          isDark ? 'bg-slate-700 text-indigo-300' : 'bg-indigo-50 text-indigo-700'
                        }`}
                      >
                        {lang === 'bn' ? toBengaliDigits(student.roll || '-') : student.roll || '-'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p
                            className={`text-sm font-black truncate ${
                              isDark ? 'text-white' : 'text-slate-800'
                            }`}
                          >
                            {student.student_name}
                          </p>
                          {extraBatchStudentIds.has(student.id) && (
                            <span
                              className={`text-[9px] font-black px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
                                isDark
                                  ? 'bg-indigo-900/40 text-indigo-300 border-indigo-700/50'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {lang === 'bn' ? 'অতিরিক্ত ব্যাচ' : 'Extra Batch'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-bold text-slate-400 truncate">
                          {student.guardian_phone || (lang === 'bn' ? 'ফোন নেই' : 'No phone')}
                        </p>
                      </div>
                      {/* Mobile Rank badge */}
                      {rank !== undefined && (
                        <span
                          className={`sm:hidden px-2.5 py-1 rounded-xl text-[11px] font-black shrink-0 ${
                            rank === 1
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              : rank === 2
                                ? 'bg-slate-200 text-slate-800 dark:bg-slate-600 dark:text-slate-100'
                                : rank === 3
                                  ? 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300'
                                  : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                          }`}
                        >
                          {formatRankLabel(rank, lang)}
                        </span>
                      )}
                    </div>

                    {/* Input + Absent Toggle */}
                    <div className="sm:col-span-5 flex items-center gap-2">
                      <div className="relative flex-1 max-w-[160px]">
                        <input
                          ref={(el) => {
                            markInputRefs.current[student.id] = el;
                          }}
                          type="text"
                          inputMode="decimal"
                          disabled={isAbsent || readOnly}
                          value={isAbsent ? 'A' : rawInputs[student.id] ?? ''}
                          onChange={(e) => handleMarkChange(student.id, e.target.value)}
                          onKeyDown={(e) => handleInputKeyDown(e, idx)}
                          placeholder={lang === 'bn' ? 'নম্বর' : 'Marks'}
                          className={`w-full h-11 px-3.5 pr-12 rounded-xl border-2 text-sm font-black outline-none transition ${
                            isAbsent
                              ? 'bg-rose-100/70 border-rose-300 text-rose-600 dark:bg-rose-900/30 dark:border-rose-700 dark:text-rose-300 cursor-not-allowed'
                              : isDark
                                ? 'bg-slate-900 border-slate-600 text-white focus:border-indigo-500'
                                : 'bg-white border-slate-200 text-slate-900 focus:border-indigo-500'
                          }`}
                        />
                        {!isAbsent && (
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                            /{formatMarkValue(activeTest.full_marks, lang)}
                          </span>
                        )}
                      </div>

                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => handleToggleAbsent(student.id)}
                          className={`h-11 px-3 rounded-xl text-[11px] font-black border-2 transition active:scale-95 shrink-0 ${
                            isAbsent
                              ? 'bg-rose-600 border-rose-600 text-white shadow-sm'
                              : isDark
                                ? 'border-slate-600 text-slate-300 hover:border-rose-500 hover:text-rose-300'
                                : 'border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-600'
                          }`}
                        >
                          {lang === 'bn' ? 'অনুপস্থিত (A)' : 'Absent (A)'}
                        </button>
                      )}

                      {isPass && (
                        <span className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-black shrink-0">
                          {lang === 'bn' ? 'পাস' : 'Pass'}
                        </span>
                      )}
                      {isFail && (
                        <span className="px-2 py-1 rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 text-[10px] font-black shrink-0">
                          {lang === 'bn' ? 'ফেল' : 'Fail'}
                        </span>
                      )}
                    </div>

                    {/* Desktop Rank */}
                    <div className="hidden sm:flex sm:col-span-2 justify-end">
                      {isAbsent ? (
                        <span className="px-2.5 py-1 rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 text-xs font-black">
                          {lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}
                        </span>
                      ) : rank !== undefined ? (
                        <span
                          className={`px-3 py-1 rounded-xl text-xs font-black ${
                            rank === 1
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                              : rank === 2
                                ? 'bg-slate-200 text-slate-800 dark:bg-slate-600 dark:text-slate-100'
                                : rank === 3
                                  ? 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300'
                                  : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                          }`}
                        >
                          {rank === 1 ? '🥇 ' : rank === 2 ? '🥈 ' : rank === 3 ? '🥉 ' : ''}
                          {formatRankLabel(rank, lang)}
                        </span>
                      ) : (
                        <span className="text-xs font-bold text-slate-400">—</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Hidden Printable PDF Sheet */}
        <div className="fixed -left-[9999px] top-0 pointer-events-none" aria-hidden="true">
          <div
            ref={pdfSheetRef}
            style={{ width: '794px', padding: '36px', backgroundColor: '#ffffff', color: '#0f172a' }}
            className="font-noto"
          >
            <div className="text-center border-b-2 border-slate-800 pb-4 mb-5">
              {madrasah?.logo_url && (
                <img
                  src={madrasah.logo_url}
                  alt=""
                  className="w-16 h-16 object-contain mx-auto mb-2"
                  crossOrigin="anonymous"
                />
              )}
              <h1 className="text-2xl font-black text-slate-900">{madrasah?.name}</h1>
              {madrasah?.address && (
                <p className="text-xs text-slate-600 mt-1">{madrasah.address}</p>
              )}
              <div className="inline-block mt-3 px-4 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm font-black">
                {activeTest.test_title} — মেধা তালিকা
              </div>
              <p className="text-xs font-bold text-slate-600 mt-2">
                বিষয়: {activeTest.subject_name} | ব্যাচ: {batchName} | তারিখ:{' '}
                {formatFullCoachingDate(activeTest.test_date, 'bn')} | পূর্ণমান:{' '}
                {formatMarkValue(activeTest.full_marks, 'bn')}
                {activeTest.pass_marks != null
                  ? ` | পাস মার্ক: ${formatMarkValue(activeTest.pass_marks, 'bn')}`
                  : ''}
              </p>
            </div>

            <div className="grid grid-cols-4 gap-3 mb-5 text-center">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] font-bold text-slate-500">পরীক্ষার্থী</div>
                <div className="text-lg font-black text-slate-900">
                  {toBengaliDigits(rankingData.presentCount)}/{toBengaliDigits(students.length)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[11px] font-bold text-amber-700">সর্বোচ্চ</div>
                <div className="text-lg font-black text-amber-900">
                  {formatMarkValue(rankingData.highest, 'bn')}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[11px] font-bold text-indigo-700">গড় নম্বর</div>
                <div className="text-lg font-black text-indigo-900">
                  {formatMarkValue(rankingData.average, 'bn')}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-[11px] font-bold text-emerald-700">পাস / ফেল</div>
                <div className="text-lg font-black text-emerald-900">
                  {activeTest.pass_marks != null
                    ? `${toBengaliDigits(rankingData.passCount)} / ${toBengaliDigits(rankingData.failCount)}`
                    : '—'}
                </div>
              </div>
            </div>

            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-800 text-white">
                  <th className="border border-slate-700 px-3 py-2 text-center w-16">মেধাস্থান</th>
                  <th className="border border-slate-700 px-3 py-2 text-center w-14">রোল</th>
                  <th className="border border-slate-700 px-3 py-2 text-left">শিক্ষার্থীর নাম</th>
                  <th className="border border-slate-700 px-3 py-2 text-center w-24">প্রাপ্ত নম্বর</th>
                  <th className="border border-slate-700 px-3 py-2 text-center w-24">মন্তব্য</th>
                </tr>
              </thead>
              <tbody>
                {rankingData.scored.map((item) => {
                  const rank = rankingData.rankMap[item.student.id] || 0;
                  const passed =
                    activeTest.pass_marks != null ? item.obtained >= activeTest.pass_marks : true;
                  return (
                    <tr key={item.student.id} className="even:bg-slate-50">
                      <td className="border border-slate-300 px-3 py-2 text-center font-black">
                        {formatRankLabel(rank, 'bn')}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold">
                        {toBengaliDigits(item.student.roll || '-')}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-bold">
                        {item.student.student_name}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-black">
                        {formatMarkValue(item.obtained, 'bn')} /{' '}
                        {formatMarkValue(activeTest.full_marks, 'bn')}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold">
                        {activeTest.pass_marks != null ? (passed ? 'পাস' : 'ফেল') : '—'}
                      </td>
                    </tr>
                  );
                })}
                {students
                  .filter((s) => draftMarks[s.id]?.absent)
                  .map((s) => (
                    <tr key={s.id} className="bg-rose-50/50">
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold text-rose-600">
                        —
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold">
                        {toBengaliDigits(s.roll || '-')}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-bold">
                        {s.student_name}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold text-rose-600">
                        অনুপস্থিত
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-center font-bold text-rose-600">
                        A
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* SMS Modal */}
        {showSmsModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <div
              className={`w-full max-w-md rounded-[2rem] border p-6 shadow-2xl space-y-4 ${
                isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-black flex items-center gap-2">
                  <Send size={18} className="text-emerald-500" />
                  <span>{lang === 'bn' ? 'রেজাল্ট SMS পাঠান' : 'Send Result SMS'}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => !sendingSms && setShowSmsModal(false)}
                  className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-900 dark:text-emerald-200 space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider opacity-75">
                  {lang === 'bn' ? 'নমুনা SMS (উপস্থিত শিক্ষার্থী):' : 'Sample SMS (Present):'}
                </div>
                <p className="whitespace-pre-line font-black">
                  {rankingData.scored[0]
                    ? buildSmsText(
                        rankingData.scored[0].student,
                        draftMarks[rankingData.scored[0].student.id] || { obtained: 0 },
                        rankingData.rankMap[rankingData.scored[0].student.id] || 1
                      )
                    : `${madrasah?.name || 'Coaching'}\nশিক্ষার্থীর নাম ${activeTest.subject_name} টেস্টে ${formatMarkValue(activeTest.full_marks, 'bn')}-এ নম্বর পেয়েছে (মেধাস্থান: ১ম)।`}
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeAbsentsSms}
                  onChange={(e) => setIncludeAbsentsSms(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span>
                  {lang === 'bn'
                    ? `অনুপস্থিত শিক্ষার্থীদের অভিভাবকদেরও SMS পাঠান (${toBengaliDigits(rankingData.absentCount)} জন)`
                    : `Also send absent notice (${rankingData.absentCount})`}
                </span>
              </label>

              <div className="flex items-center justify-between text-xs font-black px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700/60">
                <span>
                  {lang === 'bn' ? 'মোট প্রাপক:' : 'Recipients:'}{' '}
                  {lang === 'bn' ? toBengaliDigits(smsRecipients.length) : smsRecipients.length}
                </span>
                {smsBalance !== null && (
                  <span className="text-indigo-600 dark:text-indigo-300">
                    {lang === 'bn' ? 'ব্যালেন্স:' : 'Balance:'}{' '}
                    {lang === 'bn' ? toBengaliDigits(smsBalance) : smsBalance}
                  </span>
                )}
              </div>

              {sendingSms && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-600">
                    <span>
                      {lang === 'bn'
                        ? `পাঠানো হচ্ছে... ${toBengaliDigits(smsProgress.sent)}/${toBengaliDigits(smsProgress.total)}`
                        : `Sending... ${smsProgress.sent}/${smsProgress.total}`}
                    </span>
                    {smsProgress.failed > 0 && (
                      <span className="text-rose-500">
                        {lang === 'bn'
                          ? `ব্যর্থ: ${toBengaliDigits(smsProgress.failed)}`
                          : `Failed: ${smsProgress.failed}`}
                      </span>
                    )}
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{
                        width: `${smsProgress.total ? ((smsProgress.sent + smsProgress.failed) / smsProgress.total) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={sendingSms}
                  onClick={() => setShowSmsModal(false)}
                  className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={sendingSms || smsRecipients.length === 0}
                  onClick={handleSendResultSms}
                  className="flex-1 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {sendingSms ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  <span>{lang === 'bn' ? 'পাঠিয়ে দিন' : 'Send Now'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* WhatsApp Share Modal */}
        {showShareModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <div
              className={`w-full max-w-md rounded-[2rem] border p-6 shadow-2xl space-y-4 ${
                isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-black flex items-center gap-2">
                  <MessageCircle size={18} className="text-green-500" />
                  <span>{lang === 'bn' ? 'মেধা তালিকা শেয়ার' : 'Share Merit List'}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowShareModal(false)}
                  className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShareTopOnly(true)}
                  className={`flex-1 py-2 rounded-xl text-xs font-black border ${
                    shareTopOnly
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'border-slate-200 dark:border-slate-600'
                  }`}
                >
                  {lang === 'bn' ? 'সেরা ১০ জন' : 'Top 10'}
                </button>
                <button
                  type="button"
                  onClick={() => setShareTopOnly(false)}
                  className={`flex-1 py-2 rounded-xl text-xs font-black border ${
                    !shareTopOnly
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'border-slate-200 dark:border-slate-600'
                  }`}
                >
                  {lang === 'bn' ? 'পূর্ণ তালিকা' : 'Full List'}
                </button>
              </div>

              <textarea
                readOnly
                value={meritShareSummary}
                rows={8}
                className={`w-full rounded-2xl p-3 text-xs font-bold border outline-none ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-200'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              />

              <input
                type="text"
                value={sharePhone}
                onChange={(e) => setSharePhone(e.target.value)}
                placeholder={
                  lang === 'bn'
                    ? 'ঐচ্ছিক: নির্দিষ্ট নম্বর (যেমন 017XXXXXXXX)'
                    : 'Optional: phone number'
                }
                className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none ${
                  isDark
                    ? 'bg-slate-900 border-slate-600 text-white'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black flex items-center justify-center gap-1.5"
                >
                  {copiedShare ? <Check size={15} className="text-emerald-500" /> : <Copy size={15} />}
                  <span>{copiedShare ? (lang === 'bn' ? 'কপি হয়েছে' : 'Copied') : lang === 'bn' ? 'কপি করুন' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openWhatsAppChooser(sharePhone, meritShareSummary)}
                  className="flex-1 py-3 rounded-2xl bg-green-600 hover:bg-green-700 text-white text-xs font-black flex items-center justify-center gap-1.5"
                >
                  <MessageCircle size={15} />
                  <span>WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==========================
  // TEST LIST VIEW
  // ==========================
  return (
    <div className="space-y-4 pb-24 font-noto animate-in fade-in duration-300">
      {toast && (
        <div
          className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[120] px-5 py-3 rounded-2xl shadow-2xl text-sm font-black flex items-center gap-2 border ${
            toast.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-400'
              : 'bg-rose-600 text-white border-rose-400'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="relative overflow-hidden rounded-[2rem] p-5 sm:p-6 bg-gradient-to-br from-indigo-600 via-blue-600 to-violet-600 text-white shadow-xl border border-white/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="w-11 h-11 rounded-2xl bg-white/20 hover:bg-white/30 backdrop-blur border border-white/30 flex items-center justify-center shrink-0 active:scale-95 transition"
              >
                <ArrowLeft size={20} strokeWidth={2.5} />
              </button>
            )}
            <div>
              <div className="flex items-center gap-2">
                <Sparkles size={18} className="text-amber-300" />
                <h2 className="text-lg sm:text-xl font-black">
                  {lang === 'bn' ? 'কুইক মডেল টেস্ট' : 'Quick Model Test'}
                </h2>
              </div>
              <p className="text-xs font-bold text-white/80 mt-0.5">
                {lang === 'bn'
                  ? '৩০ সেকেন্ডে টেস্ট নিন, মেধা তালিকা তৈরি করুন ও অভিভাবকদের SMS পাঠান'
                  : 'Create tests in 30s, auto-rank merit, and SMS guardians'}
              </p>
            </div>
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-5 py-3 rounded-2xl bg-white text-indigo-700 hover:bg-indigo-50 text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-lg active:scale-95 transition shrink-0"
            >
              <Plus size={18} strokeWidth={3} />
              <span>{lang === 'bn' ? 'নতুন কুইক টেস্ট' : 'New Quick Test'}</span>
            </button>
          )}
        </div>

        {/* Filter row */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="sm:col-span-2 relative">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/60"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                lang === 'bn' ? 'টেস্ট বা বিষয় খুঁজুন...' : 'Search test or subject...'
              }
              className="w-full h-11 pl-10 pr-4 rounded-xl bg-white/15 border border-white/25 text-white placeholder:text-white/60 text-xs sm:text-sm font-bold outline-none focus:bg-white/20"
            />
          </div>
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            className="h-11 px-3.5 rounded-xl bg-white/15 border border-white/25 text-white text-xs sm:text-sm font-bold outline-none focus:bg-white/20"
          >
            <option value="all" className="text-slate-900">
              {lang === 'bn' ? 'সকল ব্যাচ' : 'All Batches'}
            </option>
            {classes.map((c) => (
              <option key={c.id} value={c.id} className="text-slate-900">
                {c.class_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Test Cards */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 size={28} className="animate-spin text-indigo-500" />
          <span className="text-sm font-bold">
            {lang === 'bn' ? 'টেস্ট তালিকা লোড হচ্ছে...' : 'Loading tests...'}
          </span>
        </div>
      ) : filteredTests.length === 0 ? (
        <div
          className={`rounded-[2rem] border p-12 text-center ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          <BookOpen size={44} className="mx-auto text-indigo-300 mb-3" />
          <h3 className={`text-base font-black ${isDark ? 'text-white' : 'text-slate-800'}`}>
            {lang === 'bn' ? 'এখনো কোনো কুইক মডেল টেস্ট নেই' : 'No quick model tests yet'}
          </h3>
          <p className="text-xs font-bold text-slate-400 mt-1 mb-5">
            {lang === 'bn'
              ? 'উপরের "নতুন কুইক টেস্ট" বাটনে ক্লিক করে সাপ্তাহিক বা দৈনিক টেস্ট তৈরি করুন।'
              : 'Click "New Quick Test" above to create your first model test.'}
          </p>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-xs font-black inline-flex items-center gap-2 shadow-md"
            >
              <Plus size={16} />
              <span>{lang === 'bn' ? 'প্রথম টেস্ট তৈরি করুন' : 'Create First Test'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredTests.map((test) => {
            const marksEntries = Object.values(test.marks_json || {});
            const enteredCount = marksEntries.length;
            const batchName = classMap[test.class_id]?.class_name || '—';
            return (
              <div
                key={test.id}
                className={`rounded-[1.75rem] border p-5 transition-all hover:shadow-lg flex flex-col justify-between gap-4 ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 hover:border-indigo-500/50'
                    : 'bg-white border-slate-200/80 hover:border-indigo-300 shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                      <span className="px-2.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300 text-[10px] font-black">
                        {batchName}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 text-[10px] font-black">
                        {test.subject_name}
                      </span>
                      {test.sms_sent_at && (
                        <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-black">
                          {lang === 'bn' ? 'SMS পাঠানো হয়েছে ✅' : 'SMS Sent ✅'}
                        </span>
                      )}
                    </div>
                    <h3
                      className={`text-base font-black truncate ${
                        isDark ? 'text-white' : 'text-slate-800'
                      }`}
                    >
                      {test.test_title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-1.5">
                      <span className="flex items-center gap-1">
                        <Calendar size={12} />
                        {formatFullCoachingDate(test.test_date, lang)}
                      </span>
                      <span>
                        {lang === 'bn' ? 'পূর্ণমান:' : 'Full:'}{' '}
                        {formatMarkValue(test.full_marks, lang)}
                      </span>
                      {test.pass_marks != null && (
                        <span>
                          {lang === 'bn' ? 'পাস:' : 'Pass:'}{' '}
                          {formatMarkValue(test.pass_marks, lang)}
                        </span>
                      )}
                      <span>
                        {lang === 'bn' ? 'এন্ট্রি:' : 'Entered:'}{' '}
                        {lang === 'bn' ? toBengaliDigits(enteredCount) : enteredCount}
                      </span>
                    </div>
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(test)}
                      className="w-9 h-9 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0 transition"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openTest(test)}
                  className="w-full py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 active:scale-[0.98] transition shadow-sm"
                >
                  <Trophy size={15} />
                  <span>
                    {readOnly
                      ? lang === 'bn'
                        ? 'মেধা তালিকা দেখুন'
                        : 'View Merit List'
                      : lang === 'bn'
                        ? 'নম্বর এন্ট্রি ও মেধা তালিকা'
                        : 'Enter Marks & Merit List'}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* 30-Second Create Test Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <form
            onSubmit={handleCreateTest}
            className={`w-full max-w-md rounded-[2rem] border p-6 shadow-2xl space-y-4 ${
              isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">
                {lang === 'bn' ? 'নতুন কুইক মডেল টেস্ট' : 'New Quick Model Test'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>

            {formError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 text-xs font-bold">
                {formError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'ব্যাচ নির্বাচন করুন *' : 'Select Batch *'}
                </label>
                <select
                  value={formClassId}
                  onChange={(e) => setFormClassId(e.target.value)}
                  className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-600 text-white'
                      : 'bg-white border-slate-200 text-slate-800'
                  }`}
                >
                  <option value="">{lang === 'bn' ? 'ব্যাচ বাছাই করুন' : 'Choose batch'}</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.class_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'টেস্টের নাম *' : 'Test Title *'}
                </label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder={lang === 'bn' ? 'সাপ্তাহিক মডেল টেস্ট - ০১' : 'Weekly Model Test - 01'}
                  className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-600 text-white'
                      : 'bg-white border-slate-200 text-slate-800'
                  }`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-black block mb-1">
                    {lang === 'bn' ? 'বিষয় *' : 'Subject *'}
                  </label>
                  <input
                    type="text"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder={lang === 'bn' ? 'গণিত' : 'Math'}
                    className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">
                    {lang === 'bn' ? 'তারিখ' : 'Date'}
                  </label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className={`w-full h-11 px-3 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'পূর্ণমান *' : 'Full Marks *'}
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {FULL_MARK_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFormFullMarks(String(preset))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border transition ${
                        Number(toEnglishDigits(formFullMarks)) === preset
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : isDark
                            ? 'border-slate-600 text-slate-300'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {lang === 'bn' ? toBengaliDigits(preset) : preset}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formFullMarks}
                    onChange={(e) => setFormFullMarks(e.target.value)}
                    placeholder={lang === 'bn' ? 'পূর্ণমান' : 'Full marks'}
                    className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formPassMarks}
                    onChange={(e) => setFormPassMarks(e.target.value)}
                    placeholder={lang === 'bn' ? 'পাস মার্ক (ঐচ্ছিক)' : 'Pass marks (opt.)'}
                    className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={creatingTest}
                className="flex-1 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {creatingTest ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                <span>{lang === 'bn' ? 'তৈরি ও নম্বর দিন' : 'Create & Enter Marks'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div
            className={`w-full max-w-sm rounded-[2rem] border p-6 shadow-2xl text-center space-y-4 ${
              isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
            }`}
          >
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300 flex items-center justify-center mx-auto">
              <Trash2 size={22} />
            </div>
            <div>
              <h3 className="text-base font-black">
                {lang === 'bn' ? 'টেস্টটি মুছে ফেলবেন?' : 'Delete this test?'}
              </h3>
              <p className="text-xs font-bold text-slate-500 mt-1">{deleteTarget.test_title}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteTest}
                className="flex-1 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-1.5"
              >
                {deleting && <Loader2 size={14} className="animate-spin" />}
                <span>{lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default QuickModelTestManager;
