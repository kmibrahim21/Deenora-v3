
import React, { useState, useEffect, useRef } from 'react';
import { X, MessageSquare, Loader2, AlertCircle, CheckCircle2, ChevronDown, BookOpen, Eye, Info, Save } from 'lucide-react';
import { Language, Student, Institution, SMSTemplate } from 'types';
import { supabase, smsApi, getAuthHeaders } from 'supabase';
import { getSmsLengthInfo } from 'utils/smsUtils';
import { ShortcodeService } from 'services/ShortcodeService';
import SmsReadyTemplatesPicker, { SelectedSmsTemplatePayload } from 'components/sms/SmsReadyTemplatesPicker';

interface SMSModalProps {
  students: Student[];
  madrasah: Institution;
  lang: Language;
  onClose: () => void;
  onSuccess: () => void;
}

const SMSModal: React.FC<SMSModalProps> = ({ students, madrasah, lang, onClose, onSuccess }) => {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [templates, setTemplates] = useState<SMSTemplate[]>([]);
  const [globalDbTemplates, setGlobalDbTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [selectedTemplateTitle, setSelectedTemplateTitle] = useState<string>('');
  const [loadedGlobalMeta, setLoadedGlobalMeta] = useState<{ title: string; originalBody: string } | null>(null);
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);
  const [showShortcodes, setShowShortcodes] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [showSaveMyForm, setShowSaveMyForm] = useState(false);
  const [myTemplateTitle, setMyTemplateTitle] = useState('');
  const [savingMyTemplate, setSavingMyTemplate] = useState(false);
  const [savedMyNotice, setSavedMyNotice] = useState(false);
  const isSendingRef = useRef(false);
  const isDark = madrasah?.theme === 'dark';

  const availableShortcodes = [
    { code: '{institution_name}', label: 'Institution Name' },
    { code: '{student_name}', label: 'Student Name' },
    { code: '{teacher_name}', label: 'Teacher Name' },
    { code: '{father_name}', label: 'Father Name' },
    { code: '{class}', label: 'Class' },
    { code: '{roll}', label: 'Roll' },
    { code: '{month}', label: 'Month' },
    { code: '{due_amount}', label: 'Due Amount' },
    { code: '{paid_amount}', label: 'Paid Amount' },
    { code: '{exam_name}', label: 'Exam Name' },
    { code: '{obtained_marks}', label: 'Obtained Marks' },
    { code: '{total_marks}', label: 'Total Marks' },
    { code: '{result_grade}', label: 'Result Grade' },
    { code: '{merit_position}', label: 'Merit Position' },
    { code: '{attendance_percentage}', label: 'Attendance %' },
  ];

  useEffect(() => { fetchTemplates(); }, [madrasah.id]);

  const fetchTemplates = async () => {
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'get_templates', institutionId: madrasah.id })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTemplates(Array.isArray(data.templates) ? data.templates : []);
        setGlobalDbTemplates(Array.isArray(data.globalTemplates) ? data.globalTemplates : []);
        return;
      }
    } catch (e) {
      console.warn("API fetch templates failed in SMSModal, fallback to client query:", e);
    }
    const { data } = await supabase.from('sms_templates').select('*').eq('institution_id', madrasah.id).order('created_at', { ascending: false });
    if (data) setTemplates(data);
  };

  const handleSelectTemplate = (payload: SelectedSmsTemplatePayload) => {
    setMessage(payload.body);
    setSelectedTemplateId(payload.id);
    setSelectedTemplateTitle(payload.title);
    setLoadedGlobalMeta(payload.isGlobal ? { title: payload.title, originalBody: payload.body } : null);
    setMyTemplateTitle(payload.title);
    setShowSaveMyForm(false);
    setSavedMyNotice(false);
    setShowTemplateDropdown(false);
  };

  const handleSaveAsMyTemplate = async () => {
    const cleanTitle = (myTemplateTitle || loadedGlobalMeta?.title || '').trim();
    const cleanBody = message.trim();
    if (!cleanTitle || !cleanBody) return;
    setSavingMyTemplate(true);
    setErrorMsg('');
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/sms', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'save_template',
          targetInstitutionId: madrasah.id,
          title: cleanTitle,
          body: cleanBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save template');
      setShowSaveMyForm(false);
      setLoadedGlobalMeta(null);
      setSavedMyNotice(true);
      await fetchTemplates();
      setTimeout(() => setSavedMyNotice(false), 3000);
    } catch (err: any) {
      setStatus('error');
      setErrorMsg(err.message || (lang === 'bn' ? 'টেমপ্লেট সেভ করা যায়নি' : 'Failed to save template'));
    } finally {
      setSavingMyTemplate(false);
    }
  };

  const handlePreview = async () => {
    if (!message.trim() || students.length === 0) return;
    setPreviewing(true);
    try {
      const data = await ShortcodeService.fetchShortcodeData(madrasah.id, [students[0].id]);
      if (data && data.length > 0) {
        const text = ShortcodeService.replaceShortcodes(message, data[0]);
        setPreviewText(text);
      }
    } catch (err) {
      console.error('Preview error:', err);
    } finally {
      setPreviewing(false);
    }
  };

  const insertShortcode = (code: string) => {
    setMessage(prev => prev + code);
    setShowShortcodes(false);
  };

  const handleSend = async () => {
    if (isSendingRef.current) return;
    if (!message.trim() || students.length === 0) return;
    isSendingRef.current = true;
    setSending(true);
    try {
      await smsApi.sendBulk(madrasah.id, students, message);
      setStatus('success');
      setTimeout(() => { onSuccess(); onClose(); }, 1500);
    } catch (err: any) {
      setStatus('error');
      setErrorMsg(err.message || (lang === 'bn' ? 'ব্যালেন্স নেই অথবা নেটওয়ার্ক সমস্যা' : 'Failed to send SMS'));
    } finally {
      isSendingRef.current = false;
      setSending(false);
    }
  };

  if (status === 'success') {
    return (
      <div className="fixed inset-0 bg-[#080A12]/40 backdrop-blur-2xl z-[500] flex items-start justify-center p-8 pt-32 animate-in fade-in zoom-in-95">
        <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-[#8D30F4]/5'} rounded-[3.5rem] p-10 flex flex-col items-center text-center shadow-2xl border`}>
           <div className="w-20 h-20 bg-green-50 text-green-500 rounded-full flex items-center justify-center mb-6 shadow-inner"><CheckCircle2 size={40} strokeWidth={2.5} /></div>
           <h2 className={`text-xl font-black mb-1 font-noto ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>সফল হয়েছে!</h2>
           <p className="text-slate-400 font-bold text-[10px] uppercase tracking-widest">{students.length} SMS Sent</p>
        </div>
      </div>
    );
  }

  const isGlobalEdited = Boolean(
    loadedGlobalMeta && message.trim() && message.trim() !== loadedGlobalMeta.originalBody.trim()
  );

  return (
    <div className="fixed inset-0 bg-[#080A12]/40 backdrop-blur-2xl z-[500] flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-300">
      <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-[#8D30F4]/5'} w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-[2.2rem] shadow-2xl p-5 sm:p-7 border animate-in zoom-in-95 relative`}>
        <button onClick={onClose} className="absolute top-5 right-5 text-slate-400 hover:text-slate-800 dark:hover:text-white transition-all"><X size={22} /></button>
        <div className="flex items-center gap-3.5 mb-5 pr-8">
          <div className="w-11 h-11 bg-[#8D30F4]/10 rounded-xl flex items-center justify-center text-[#8D30F4] shrink-0"><MessageSquare size={22} /></div>
          <div className="min-w-0">
            <h2 className={`text-lg font-black font-noto leading-tight ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
              {lang === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}
            </h2>
            <p className="text-[10px] font-black text-[#8D30F4]/70 uppercase tracking-widest mt-0.5">
              {lang === 'bn' ? `${students.length} জন শিক্ষার্থী নির্বাচিত` : `${students.length} Students Selected`}
            </p>
          </div>
        </div>

        <div className="space-y-4">
          {/* Ready Global + Custom Templates Accordion */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                {lang === 'bn' ? 'রেডি ও সেভড টেমপ্লেট' : 'Ready & Saved Templates'}
              </label>
            </div>
            <button
              type="button"
              onClick={() => setShowTemplateDropdown(!showTemplateDropdown)}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border text-xs font-black shadow-xs transition-all cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <BookOpen size={15} className="text-[#8D30F4] shrink-0" />
                <span className="truncate font-noto">
                  {selectedTemplateTitle || (lang === 'bn' ? 'টেমপ্লেট বেছে নিন' : 'Choose Template')}
                </span>
              </div>
              <ChevronDown size={16} className={`text-slate-400 shrink-0 transition-transform ${showTemplateDropdown ? 'rotate-180' : ''}`} />
            </button>

            {showTemplateDropdown && (
              <div className={`p-3 rounded-2xl border animate-in slide-in-from-top-2 ${isDark ? 'bg-slate-900/90 border-slate-700' : 'bg-slate-50/70 border-slate-200'}`}>
                <SmsReadyTemplatesPicker
                  lang={lang}
                  institutionName={madrasah?.name}
                  customTemplates={templates}
                  globalDbTemplates={globalDbTemplates}
                  selectedId={selectedTemplateId}
                  onSelect={handleSelectTemplate}
                  compact
                  isDark={isDark}
                />
              </div>
            )}
          </div>

          {/* Editable SMS Textarea */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap justify-between items-center gap-2 px-1">
              <div className="flex items-center gap-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  {lang === 'bn' ? 'বার্তা লিখুন বা এডিট করুন' : 'Compose / Edit Message'}
                </label>
                <button
                  type="button"
                  onClick={() => setShowShortcodes(!showShortcodes)}
                  className="text-[10px] font-black text-[#8D30F4] uppercase tracking-widest flex items-center gap-1 hover:opacity-80 transition-all cursor-pointer"
                >
                  <Info size={12} /> Shortcodes
                </button>
              </div>
              <span className="text-[10px] font-black text-[#8D30F4] uppercase tracking-widest tabular-nums">
                {(() => {
                  const previewMsg = madrasah ? ShortcodeService.getPreviewMessage(message, madrasah.name) : message;
                  const info = getSmsLengthInfo(previewMsg);
                  return `${info.isBangla ? 'BN' : 'EN'} | ${info.length}/${info.maxAllowed} (${info.parts} SMS)`;
                })()}
              </span>
            </div>

            {showShortcodes && (
              <div className={`flex flex-wrap gap-1.5 p-2.5 rounded-xl border animate-in slide-in-from-top-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                {availableShortcodes.map(sc => (
                  <button
                    key={sc.code}
                    type="button"
                    onClick={() => insertShortcode(sc.code)}
                    className={`px-2 py-1 border rounded-lg text-[9px] font-bold transition-all cursor-pointer ${isDark ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-[#8D30F4] hover:text-[#8D30F4]' : 'bg-white border-slate-200 text-slate-600 hover:border-[#8D30F4] hover:text-[#8D30F4]'}`}
                  >
                    {sc.code}
                  </button>
                ))}
              </div>
            )}

            <textarea
              className={`w-full h-28 px-4 py-3.5 border rounded-2xl outline-none font-medium font-noto text-sm focus:border-[#8D30F4]/40 resize-none shadow-inner leading-relaxed ${isDark ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500' : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400'}`}
              placeholder={lang === 'bn' ? 'মেসেজ লিখুন বা উপরের টেমপ্লেট ক্লিক করে এডিট করুন...' : 'Type message or click a template above to edit...'}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />

            {/* Save as My Template pill — shown cleanly only after editing a Ready Global Template */}
            {isGlobalEdited && !showSaveMyForm && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMyTemplateTitle(loadedGlobalMeta?.title || '');
                    setShowSaveMyForm(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer font-noto"
                >
                  <Save size={12} />
                  <span>{lang === 'bn' ? 'নিজের টেমপ্লেট হিসেবে সেভ করুন' : 'Save as My Template'}</span>
                </button>
              </div>
            )}

            {showSaveMyForm && (
              <div className={`p-3 rounded-xl border space-y-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-blue-50/60 border-blue-200'}`}>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={myTemplateTitle}
                    onChange={(e) => setMyTemplateTitle(e.target.value)}
                    placeholder={lang === 'bn' ? 'টেমপ্লেটের নাম লিখুন...' : 'Template title...'}
                    className={`flex-1 h-9 px-3 rounded-lg border text-xs font-bold font-noto outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
                  />
                  <button
                    type="button"
                    onClick={handleSaveAsMyTemplate}
                    disabled={savingMyTemplate || !myTemplateTitle.trim() || !message.trim()}
                    className="h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer font-noto"
                  >
                    {savingMyTemplate ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                    <span>{lang === 'bn' ? 'সেভ' : 'Save'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSaveMyForm(false)}
                    className="h-9 px-2 rounded-lg text-xs font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {savedMyNotice && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-black font-noto flex items-center gap-1.5">
                <CheckCircle2 size={14} />
                <span>{lang === 'bn' ? 'আপনার প্রতিষ্ঠানের কাস্টম টেমপ্লেট হিসেবে সেভ হয়েছে!' : 'Saved to your institution templates!'}</span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handlePreview}
              disabled={previewing || !message.trim()}
              className={`w-full py-2.5 rounded-xl font-black text-[10px] uppercase border flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
            >
              {previewing ? <Loader2 className="animate-spin" size={14} /> : <Eye size={14} />} Preview SMS
            </button>

            {previewText && (
              <div className={`p-3.5 rounded-2xl border animate-in slide-in-from-top-2 ${isDark ? 'bg-blue-900/10 border-blue-900/20' : 'bg-blue-50/50 border-blue-100'}`}>
                <p className="text-[8px] font-black text-blue-400 uppercase mb-1 tracking-widest">Preview (First Student)</p>
                <p className={`text-xs font-medium leading-relaxed whitespace-pre-line font-noto ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{previewText}</p>
              </div>
            )}
          </div>

          {status === 'error' && <div className="bg-red-50 p-3 rounded-xl flex items-center gap-2 text-red-500 text-[10px] font-black border border-red-100 animate-in slide-in-from-top-2"><AlertCircle size={14} className="shrink-0" /> {errorMsg}</div>}
          <button
            type="button"
            onClick={handleSend}
            disabled={sending || !message.trim() || (madrasah ? getSmsLengthInfo(ShortcodeService.getPreviewMessage(message, madrasah.name)) : getSmsLengthInfo(message)).parts > 7}
            className="w-full py-3.5 premium-btn text-white font-black rounded-2xl shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-3 text-sm uppercase tracking-widest cursor-pointer"
          >
            {sending ? <Loader2 className="animate-spin" size={20} /> : (lang === 'bn' ? 'বার্তা পাঠান' : 'Send SMS')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SMSModal;

