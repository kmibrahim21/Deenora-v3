import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Plus,
  ArrowLeft,
  Phone,
  MessageCircle,
  Mail,
  UserCheck,
  Search,
  Loader2,
  Edit3,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Clock,
  Users,
  Send,
} from 'lucide-react';
import { supabase, smsApi } from 'supabase';
import {
  AdmissionInquiry,
  AdmissionInquiryStatus,
  Class,
  Institution,
  Language,
  Profile,
  Student,
  UserRole,
} from 'types';
import {
  daysFromToday,
  formatFullCoachingDate,
  getTodayIsoDate,
  isCoachingInstitution,
  toBengaliDigits,
  toEnglishDigits,
} from 'utils/coachingHelper';
import { openWhatsAppChooser } from 'utils/whatsapp';

interface AdmissionInquiryManagerProps {
  lang: Language;
  madrasah: Institution | null;
  readOnly?: boolean;
  onBack?: () => void;
  onConvertToStudent: (inquiry: AdmissionInquiry) => void;
  profile?: Profile | null;
  role?: UserRole;
  dataVersion?: number;
}

type FilterPill = 'today' | 'new' | 'follow_up' | 'admitted' | 'all';

const SOURCE_CHIPS = ['সরাসরি', 'ফোন কল', 'ফেসবুক', 'রেফারেন্স'] as const;

const STATUS_META: Record<
  AdmissionInquiryStatus,
  { labelBn: string; labelEn: string; cls: string }
> = {
  new: {
    labelBn: 'নতুন',
    labelEn: 'New',
    cls: 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300',
  },
  follow_up: {
    labelBn: 'ফলো-আপ',
    labelEn: 'Follow-up',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  },
  admitted: {
    labelBn: 'ভর্তি হয়েছে',
    labelEn: 'Admitted',
    cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  lost: {
    labelBn: 'আগ্রহী নয়',
    labelEn: 'Lost',
    cls: 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
  },
};

const addDaysIso = (days: number): string => {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const AdmissionInquiryManager: React.FC<AdmissionInquiryManagerProps> = ({
  lang,
  madrasah,
  readOnly = false,
  onBack,
  onConvertToStudent,
  profile,
  role,
  dataVersion,
}) => {
  const isCoaching = isCoachingInstitution(madrasah);
  const isDark = madrasah?.theme === 'dark';
  const institutionId = madrasah?.id || '';

  const isAdmin =
    role === 'madrasah_admin' || role === 'super_admin' || role === 'manager' || !role;
  const canSendSMS = !readOnly && (isAdmin || Boolean(profile?.permissions?.can_send_sms));

  const [inquiries, setInquiries] = useState<AdmissionInquiry[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<FilterPill>('today');
  const [searchQuery, setSearchQuery] = useState('');

  // Add/Edit modal
  const [showModal, setShowModal] = useState(false);
  const [editingInquiry, setEditingInquiry] = useState<AdmissionInquiry | null>(null);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formGuardian, setFormGuardian] = useState('');
  const [formClassId, setFormClassId] = useState('');
  const [formSource, setFormSource] = useState<string>('সরাসরি');
  const [formFollowUpDate, setFormFollowUpDate] = useState(getTodayIsoDate());
  const [formStatus, setFormStatus] = useState<AdmissionInquiryStatus>('new');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Follow-up SMS modal
  const [smsTarget, setSmsTarget] = useState<AdmissionInquiry | null>(null);
  const [smsText, setSmsText] = useState('');
  const [sendingSms, setSendingSms] = useState(false);

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState<AdmissionInquiry | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const todayStr = getTodayIsoDate();

  const fetchData = useCallback(async () => {
    if (!institutionId || !isCoaching) return;
    setLoading(true);
    try {
      const [inqRes, clsRes] = await Promise.all([
        supabase
          .from('admission_inquiries')
          .select('*')
          .eq('institution_id', institutionId)
          .order('created_at', { ascending: false }),
        supabase
          .from('classes')
          .select('*')
          .eq('institution_id', institutionId)
          .order('sort_order', { ascending: true }),
      ]);

      if (!inqRes.error && Array.isArray(inqRes.data)) {
        setInquiries(inqRes.data as AdmissionInquiry[]);
      }
      if (!clsRes.error && Array.isArray(clsRes.data)) {
        setClasses(clsRes.data as Class[]);
      }
    } catch (err) {
      console.error('Failed loading inquiries:', err);
      showToast('error', lang === 'bn' ? 'তথ্য লোড করতে সমস্যা হয়েছে' : 'Failed to load inquiries');
    } finally {
      setLoading(false);
    }
  }, [institutionId, isCoaching, lang, showToast]);

  useEffect(() => {
    fetchData();
  }, [fetchData, dataVersion]);

  const counts = useMemo(() => {
    const todayDue = inquiries.filter(
      (i) =>
        (i.status === 'new' || i.status === 'follow_up') &&
        Boolean(i.follow_up_date) &&
        String(i.follow_up_date) <= todayStr
    ).length;
    const newCount = inquiries.filter((i) => i.status === 'new').length;
    const followUpCount = inquiries.filter((i) => i.status === 'follow_up').length;
    const admittedCount = inquiries.filter((i) => i.status === 'admitted').length;
    return { todayDue, newCount, followUpCount, admittedCount, all: inquiries.length };
  }, [inquiries, todayStr]);

  const filteredInquiries = useMemo(() => {
    return inquiries.filter((item) => {
      if (activeFilter === 'today') {
        const isDue =
          (item.status === 'new' || item.status === 'follow_up') &&
          Boolean(item.follow_up_date) &&
          String(item.follow_up_date) <= todayStr;
        if (!isDue) return false;
      } else if (activeFilter === 'new' && item.status !== 'new') {
        return false;
      } else if (activeFilter === 'follow_up' && item.status !== 'follow_up') {
        return false;
      } else if (activeFilter === 'admitted' && item.status !== 'admitted') {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.student_name.toLowerCase().includes(q) ||
          (item.phone || '').includes(toEnglishDigits(q)) ||
          (item.guardian_name || '').toLowerCase().includes(q) ||
          (item.interested_batch_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [inquiries, activeFilter, searchQuery, todayStr]);

  const openAddModal = () => {
    setEditingInquiry(null);
    setFormName('');
    setFormPhone('');
    setFormGuardian('');
    setFormClassId('');
    setFormSource('সরাসরি');
    setFormFollowUpDate(addDaysIso(1));
    setFormStatus('new');
    setFormNotes('');
    setFormError('');
    setShowModal(true);
  };

  const openEditModal = (item: AdmissionInquiry) => {
    setEditingInquiry(item);
    setFormName(item.student_name || '');
    setFormPhone(item.phone || '');
    setFormGuardian(item.guardian_name || '');
    setFormClassId(item.interested_class_id || '');
    setFormSource(item.source || 'সরাসরি');
    setFormFollowUpDate(item.follow_up_date || '');
    setFormStatus(item.status || 'new');
    setFormNotes(item.notes || '');
    setFormError('');
    setShowModal(true);
  };

  const handleSaveInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !institutionId) return;

    const cleanPhone = toEnglishDigits(formPhone).replace(/[^\d+]/g, '').trim();
    if (!formName.trim()) {
      setFormError(lang === 'bn' ? 'শিক্ষার্থীর নাম লিখুন' : 'Student name is required');
      return;
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      setFormError(lang === 'bn' ? 'সঠিক মোবাইল নম্বর দিন' : 'Valid phone number is required');
      return;
    }

    const selectedBatch = classes.find((c) => c.id === formClassId);
    const payload = {
      institution_id: institutionId,
      student_name: formName.trim(),
      phone: cleanPhone,
      guardian_name: formGuardian.trim() || null,
      interested_class_id: formClassId || null,
      interested_batch_name: selectedBatch?.class_name || null,
      source: formSource || 'সরাসরি',
      status: formStatus,
      follow_up_date: formFollowUpDate || null,
      notes: formNotes.trim() || null,
      updated_at: new Date().toISOString(),
    };

    setSaving(true);
    setFormError('');
    try {
      if (editingInquiry) {
        const { data, error } = await supabase
          .from('admission_inquiries')
          .update(payload)
          .eq('id', editingInquiry.id)
          .eq('institution_id', institutionId)
          .select('*')
          .single();
        if (error) throw error;
        const updated = data as AdmissionInquiry;
        setInquiries((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
        showToast('success', lang === 'bn' ? 'ইনকোয়ারি আপডেট হয়েছে' : 'Inquiry updated');
      } else {
        const { data, error } = await supabase
          .from('admission_inquiries')
          .insert([payload])
          .select('*')
          .single();
        if (error) throw error;
        const created = data as AdmissionInquiry;
        setInquiries((prev) => [created, ...prev]);
        // Switch filter so newly added item is immediately visible if today filter hides it
        if (activeFilter === 'today' && (!created.follow_up_date || created.follow_up_date > todayStr)) {
          setActiveFilter('new');
        }
        showToast('success', lang === 'bn' ? 'নতুন ইনকোয়ারি যুক্ত হয়েছে' : 'Inquiry added');
      }
      setShowModal(false);
    } catch (err: any) {
      console.error('Save inquiry error:', err);
      setFormError(
        err?.message || (lang === 'bn' ? 'সংরক্ষণ করা যায়নি' : 'Failed to save inquiry')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteInquiry = async () => {
    if (!deleteTarget || readOnly) return;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from('admission_inquiries')
        .delete()
        .eq('id', deleteTarget.id)
        .eq('institution_id', institutionId);
      if (error) throw error;
      setInquiries((prev) => prev.filter((i) => i.id !== deleteTarget.id));
      setDeleteTarget(null);
      showToast('success', lang === 'bn' ? 'ইনকোয়ারি মুছে ফেলা হয়েছে' : 'Inquiry deleted');
    } catch (err) {
      console.error('Delete inquiry error:', err);
      showToast('error', lang === 'bn' ? 'মুছে ফেলা যায়নি' : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const buildFollowUpText = (item: AdmissionInquiry) => {
    const instName = madrasah?.name || 'Coaching Center';
    const batchPart = item.interested_batch_name ? ` (${item.interested_batch_name})` : '';
    return `আসসালামু আলাইকুম। ${instName}-এ ${item.student_name}${batchPart}-এর ভর্তির বিষয়ে যোগাযোগ করার জন্য ধন্যবাদ। বিস্তারিত জানতে কল করুন বা সরাসরি অফিসে আসুন।`;
  };

  const openSmsModal = (item: AdmissionInquiry) => {
    setSmsTarget(item);
    setSmsText(buildFollowUpText(item));
  };

  const handleSendFollowUpSms = async () => {
    if (!smsTarget || !smsText.trim() || !institutionId || sendingSms) return;
    setSendingSms(true);
    try {
      const pseudoStudent = {
        id: '00000000-0000-0000-0000-000000000000',
        student_name: smsTarget.student_name,
        guardian_phone: smsTarget.phone,
      } as Student;
      await smsApi.sendBulk(institutionId, [pseudoStudent], smsText.trim());
      if (smsTarget.status === 'new') {
        await supabase
          .from('admission_inquiries')
          .update({ status: 'follow_up', updated_at: new Date().toISOString() })
          .eq('id', smsTarget.id)
          .eq('institution_id', institutionId);
        setInquiries((prev) =>
          prev.map((i) => (i.id === smsTarget.id ? { ...i, status: 'follow_up' } : i))
        );
      }
      setSmsTarget(null);
      showToast('success', lang === 'bn' ? 'ফলো-আপ SMS পাঠানো হয়েছে ✅' : 'Follow-up SMS sent');
    } catch (err: any) {
      console.error('Inquiry SMS error:', err);
      showToast('error', err?.message || (lang === 'bn' ? 'SMS পাঠানো যায়নি' : 'Failed to send SMS'));
    } finally {
      setSendingSms(false);
    }
  };

  if (!isCoaching) return null;

  const filterPills: { key: FilterPill; label: string; count: number; accent: string }[] = [
    {
      key: 'today',
      label: lang === 'bn' ? 'আজকের ফলো-আপ' : 'Due Today',
      count: counts.todayDue,
      accent: 'amber',
    },
    {
      key: 'new',
      label: lang === 'bn' ? 'নতুন (New)' : 'New',
      count: counts.newCount,
      accent: 'blue',
    },
    {
      key: 'follow_up',
      label: lang === 'bn' ? 'ফলো-আপ চলছে' : 'Follow-up',
      count: counts.followUpCount,
      accent: 'indigo',
    },
    {
      key: 'admitted',
      label: lang === 'bn' ? 'ভর্তি হয়েছে' : 'Admitted',
      count: counts.admittedCount,
      accent: 'emerald',
    },
    {
      key: 'all',
      label: lang === 'bn' ? 'সবগুলো' : 'All',
      count: counts.all,
      accent: 'slate',
    },
  ];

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
      <div className="relative overflow-hidden rounded-[2rem] p-5 sm:p-6 bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-700 text-white shadow-xl border border-white/20">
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
              <h2 className="text-lg sm:text-xl font-black">
                {lang === 'bn' ? 'ভর্তি আগ্রহী / ইনকোয়ারি' : 'Admission Inquiries'}
              </h2>
              <p className="text-xs font-bold text-white/85 mt-0.5">
                {lang === 'bn'
                  ? 'আগ্রহী শিক্ষার্থীদের তালিকা, ফলো-আপ কল/SMS ও ১-ক্লিকে ভর্তি রূপান্তর'
                  : 'Track leads, follow up via Call/WhatsApp/SMS, and convert to students'}
              </p>
            </div>
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={openAddModal}
              className="px-5 py-3 rounded-2xl bg-white text-teal-700 hover:bg-teal-50 text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-lg active:scale-95 transition shrink-0"
            >
              <Plus size={18} strokeWidth={3} />
              <span>{lang === 'bn' ? 'নতুন ইনকোয়ারি' : 'Add Inquiry'}</span>
            </button>
          )}
        </div>

        {/* Search */}
        <div className="mt-4 relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/60" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              lang === 'bn'
                ? 'নাম, মোবাইল বা ব্যাচ দিয়ে খুঁজুন...'
                : 'Search name, phone, or batch...'
            }
            className="w-full h-11 pl-10 pr-4 rounded-xl bg-white/15 border border-white/25 text-white placeholder:text-white/60 text-xs sm:text-sm font-bold outline-none focus:bg-white/20"
          />
        </div>
      </div>

      {/* Top KPI Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        {filterPills.map((pill) => {
          const isActive = activeFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              onClick={() => setActiveFilter(pill.key)}
              className={`px-3.5 py-2.5 rounded-2xl border text-xs font-black flex items-center gap-2 whitespace-nowrap transition active:scale-95 shrink-0 ${
                isActive
                  ? 'bg-teal-600 border-teal-600 text-white shadow-md'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-300 hover:border-teal-500/50'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-teal-300 shadow-sm'
              }`}
            >
              <span>{pill.label}</span>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : pill.key === 'today' && pill.count > 0
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                      : isDark
                        ? 'bg-slate-700 text-slate-300'
                        : 'bg-slate-100 text-slate-600'
                }`}
              >
                {lang === 'bn' ? toBengaliDigits(pill.count) : pill.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Inquiry Cards */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 size={28} className="animate-spin text-teal-500" />
          <span className="text-sm font-bold">
            {lang === 'bn' ? 'তালিকা লোড হচ্ছে...' : 'Loading inquiries...'}
          </span>
        </div>
      ) : filteredInquiries.length === 0 ? (
        <div
          className={`rounded-[2rem] border p-12 text-center ${
            isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          <Users size={44} className="mx-auto text-teal-300 mb-3" />
          <h3 className={`text-base font-black ${isDark ? 'text-white' : 'text-slate-800'}`}>
            {activeFilter === 'today'
              ? lang === 'bn'
                ? 'আজকে কোনো পেন্ডিং ফলো-আপ নেই 🎉'
                : 'No pending follow-ups for today 🎉'
              : lang === 'bn'
                ? 'কোনো ইনকোয়ারি পাওয়া যায়নি'
                : 'No inquiries found'}
          </h3>
          {activeFilter !== 'all' && counts.all > 0 && (
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className="mt-4 px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-black"
            >
              {lang === 'bn' ? `সবগুলো দেখুন (${toBengaliDigits(counts.all)})` : `View All (${counts.all})`}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredInquiries.map((item) => {
            const stMeta = STATUS_META[item.status] || STATUS_META.new;
            const daysDiff = daysFromToday(item.follow_up_date);
            const isActiveLead = item.status === 'new' || item.status === 'follow_up';
            const isOverdue = isActiveLead && daysDiff !== null && daysDiff < 0;
            const isTodayDue = isActiveLead && daysDiff === 0;

            return (
              <div
                key={item.id}
                className={`rounded-[1.75rem] border p-5 flex flex-col justify-between gap-4 transition hover:shadow-md ${
                  isOverdue
                    ? isDark
                      ? 'bg-slate-800 border-rose-500/60'
                      : 'bg-white border-rose-300 shadow-sm'
                    : isTodayDue
                      ? isDark
                        ? 'bg-slate-800 border-amber-500/60'
                        : 'bg-white border-amber-300 shadow-sm'
                      : isDark
                        ? 'bg-slate-800 border-slate-700'
                        : 'bg-white border-slate-200 shadow-sm'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${stMeta.cls}`}>
                          {lang === 'bn' ? stMeta.labelBn : stMeta.labelEn}
                        </span>
                        {item.source && (
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 text-[10px] font-bold">
                            {item.source}
                          </span>
                        )}
                        {isOverdue && (
                          <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 text-[10px] font-black flex items-center gap-1">
                            <Clock size={10} />
                            {lang === 'bn' ? 'ফলো-আপ মেয়াদোত্তীর্ণ' : 'Overdue'}
                          </span>
                        )}
                        {isTodayDue && (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 text-[10px] font-black flex items-center gap-1">
                            <Clock size={10} />
                            {lang === 'bn' ? 'আজকের ফলো-আপ' : 'Due Today'}
                          </span>
                        )}
                      </div>
                      <h3
                        className={`text-base font-black truncate ${
                          isDark ? 'text-white' : 'text-slate-800'
                        }`}
                      >
                        {item.student_name}
                      </h3>
                      <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        {item.phone}
                        {item.guardian_name ? ` • ${item.guardian_name}` : ''}
                      </p>
                    </div>

                    {!readOnly && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="w-8 h-8 rounded-xl text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center justify-center"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          className="w-8 h-8 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    {item.interested_batch_name && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300 font-black">
                        {item.interested_batch_name}
                      </span>
                    )}
                    {item.follow_up_date && (
                      <span className="flex items-center gap-1">
                        <Calendar size={12} />
                        {lang === 'bn' ? 'ফলো-আপ:' : 'Follow-up:'}{' '}
                        {formatFullCoachingDate(item.follow_up_date, lang)}
                      </span>
                    )}
                  </div>

                  {item.notes && (
                    <p
                      className={`text-xs font-medium rounded-xl px-3 py-2 ${
                        isDark ? 'bg-slate-900/60 text-slate-300' : 'bg-slate-50 text-slate-600'
                      }`}
                    >
                      {item.notes}
                    </p>
                  )}
                </div>

                {/* 1-Click Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-700/70">
                  <a
                    href={`tel:${item.phone}`}
                    className="flex-1 min-w-[72px] py-2 px-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 text-xs font-black flex items-center justify-center gap-1.5 transition"
                  >
                    <Phone size={14} />
                    <span>{lang === 'bn' ? 'কল' : 'Call'}</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => openWhatsAppChooser(item.phone, buildFollowUpText(item))}
                    className="flex-1 min-w-[82px] py-2 px-2.5 rounded-xl bg-green-50 hover:bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300 text-xs font-black flex items-center justify-center gap-1.5 transition"
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp</span>
                  </button>

                  {canSendSMS && (
                    <button
                      type="button"
                      onClick={() => openSmsModal(item)}
                      className="flex-1 min-w-[76px] py-2 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 text-xs font-black flex items-center justify-center gap-1.5 transition"
                    >
                      <Mail size={14} />
                      <span>SMS</span>
                    </button>
                  )}

                  {item.status !== 'admitted' && !readOnly && (
                    <button
                      type="button"
                      onClick={() => onConvertToStudent(item)}
                      className="w-full sm:w-auto sm:flex-1 min-w-[120px] py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition"
                    >
                      <UserCheck size={15} />
                      <span>{lang === 'bn' ? 'ভর্তি করুন' : 'Convert to Student'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
          <form
            onSubmit={handleSaveInquiry}
            className={`w-full max-w-md rounded-[2rem] border p-6 shadow-2xl space-y-3.5 my-auto ${
              isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">
                {editingInquiry
                  ? lang === 'bn'
                    ? 'ইনকোয়ারি সম্পাদনা'
                    : 'Edit Inquiry'
                  : lang === 'bn'
                    ? 'নতুন ভর্তি আগ্রহী / ইনকোয়ারি'
                    : 'New Admission Inquiry'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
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
                  {lang === 'bn' ? 'শিক্ষার্থীর নাম *' : 'Student Name *'}
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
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
                    {lang === 'bn' ? 'মোবাইল নম্বর *' : 'Mobile Number *'}
                  </label>
                  <input
                    type="tel"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">
                    {lang === 'bn' ? 'অভিভাবকের নাম' : 'Guardian Name'}
                  </label>
                  <input
                    type="text"
                    value={formGuardian}
                    onChange={(e) => setFormGuardian(e.target.value)}
                    className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'আগ্রহী ব্যাচ' : 'Interested Batch'}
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
                  <option value="">{lang === 'bn' ? 'নির্বাচন করুন (ঐচ্ছিক)' : 'Select batch (opt.)'}</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.class_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'কোথা থেকে জেনেছে (Source)' : 'Source'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SOURCE_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setFormSource(chip)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border transition ${
                        formSource === chip
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : isDark
                            ? 'border-slate-600 text-slate-300'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-black block mb-1">
                    {lang === 'bn' ? 'ফলো-আপের তারিখ' : 'Follow-up Date'}
                  </label>
                  <input
                    type="date"
                    value={formFollowUpDate}
                    onChange={(e) => setFormFollowUpDate(e.target.value)}
                    className={`w-full h-11 px-3 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-xs font-black block mb-1">
                    {lang === 'bn' ? 'অবস্থা (Status)' : 'Status'}
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as AdmissionInquiryStatus)}
                    className={`w-full h-11 px-3 rounded-xl border text-sm font-bold outline-none ${
                      isDark
                        ? 'bg-slate-900 border-slate-600 text-white'
                        : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    <option value="new">{lang === 'bn' ? 'নতুন' : 'New'}</option>
                    <option value="follow_up">{lang === 'bn' ? 'ফলো-আপ' : 'Follow-up'}</option>
                    <option value="admitted">{lang === 'bn' ? 'ভর্তি হয়েছে' : 'Admitted'}</option>
                    <option value="lost">{lang === 'bn' ? 'আগ্রহী নয়' : 'Lost'}</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: lang === 'bn' ? 'আজ' : 'Today', days: 0 },
                  { label: lang === 'bn' ? 'আগামীকাল' : 'Tomorrow', days: 1 },
                  { label: lang === 'bn' ? '৩ দিন পর' : '+3d', days: 3 },
                  { label: lang === 'bn' ? '৭ দিন পর' : '+7d', days: 7 },
                ].map((q) => (
                  <button
                    key={q.days}
                    type="button"
                    onClick={() => setFormFollowUpDate(addDaysIso(q.days))}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      isDark
                        ? 'border-slate-600 text-slate-300 hover:bg-slate-700'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <div>
                <label className="text-xs font-black block mb-1">
                  {lang === 'bn' ? 'নোটস (ঐচ্ছিক)' : 'Notes (optional)'}
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'যেমন: শুক্রবারে এসে ভর্তি হবে বলেছে...'
                      : 'e.g., Will visit on Friday...'
                  }
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-600 text-white'
                      : 'bg-white border-slate-200 text-slate-800'
                  }`}
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {saving && <Loader2 size={15} className="animate-spin" />}
                <span>{lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Follow-up SMS Modal */}
      {smsTarget && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div
            className={`w-full max-w-md rounded-[2rem] border p-6 shadow-2xl space-y-4 ${
              isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black">
                {lang === 'bn' ? 'ফলো-আপ SMS পাঠান' : 'Send Follow-up SMS'}
              </h3>
              <button
                type="button"
                onClick={() => !sendingSms && setSmsTarget(null)}
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs font-bold text-slate-500">
              {smsTarget.student_name} • {smsTarget.phone}
            </p>
            <textarea
              rows={4}
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
              className={`w-full rounded-2xl p-3 text-xs font-bold border outline-none ${
                isDark
                  ? 'bg-slate-900 border-slate-600 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={sendingSms}
                onClick={() => setSmsTarget(null)}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-600 text-xs font-black"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={sendingSms || !smsText.trim()}
                onClick={handleSendFollowUpSms}
                className="flex-1 py-3 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {sendingSms ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                <span>{lang === 'bn' ? 'SMS পাঠান' : 'Send SMS'}</span>
              </button>
            </div>
          </div>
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
                {lang === 'bn' ? 'ইনকোয়ারি মুছে ফেলবেন?' : 'Delete this inquiry?'}
              </h3>
              <p className="text-xs font-bold text-slate-500 mt-1">{deleteTarget.student_name}</p>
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
                onClick={handleDeleteInquiry}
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

export default AdmissionInquiryManager;
