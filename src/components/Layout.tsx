
import React, { useState, useEffect } from 'react';
import { Home, User, BookOpen, Wallet, ShieldCheck, BarChart3, CreditCard, RefreshCw, Smartphone, Bell, X, Info, AlertTriangle, CheckCircle2, Clock, Calculator, ClipboardList, GraduationCap, Banknote, MessageSquare, Users, Mic, Play, UserCheck, Building2, MessageCircle, MessageSquareText, Library, LayoutDashboard, FileText, Radio, FileQuestion, BedDouble } from 'lucide-react';
import { View, Language, Institution, Transaction, Profile } from 'types';
import { t } from 'translations';
import { supabase } from 'supabase';
import { hardReload } from 'utils/reloadUtils';
import { hasAdmissionFormAccess } from 'utils/packageUtils';
import { useOfflineStatus } from '../hooks/useOffline';
import MultiCalendarHeader from './MultiCalendarHeader';
import { BranchSwitcher } from './branch/BranchSwitcher';

interface LayoutProps {
  children: React.ReactNode;
  currentView: View;
  setView: (view: View) => void;
  lang: Language;
  madrasah: Institution | null;
  profile?: Profile | null;
  isMobileChatActive?: boolean;
  selectedYear?: any;
  activeYear?: any;
  isHistoricalMode?: boolean;
  onReturnToCurrentYear?: () => void;
  isArchivedEditUnlocked?: boolean;
  onUnlockArchivedEdit?: () => void;
  onLockArchivedEdit?: () => void;
  activeBranchId?: string | null;
  onSwitchBranch?: (branchId: string) => void;
}

interface AppNotification {
  id: string;
  title: string;
  desc: string;
  type: 'info' | 'success' | 'error' | 'warning';
  time: string;
}

const Layout: React.FC<LayoutProps> = ({ 
  children, 
  currentView, 
  setView, 
  lang, 
  madrasah, 
  profile, 
  isMobileChatActive = false, 
  selectedYear, 
  activeYear,
  isHistoricalMode = false, 
  onReturnToCurrentYear,
  isArchivedEditUnlocked = false,
  onUnlockArchivedEdit,
  onLockArchivedEdit,
  activeBranchId,
  onSwitchBranch
}) => {
  const isOnline = useOfflineStatus();
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showUnlockConfirmModal, setShowUnlockConfirmModal] = useState(false);
  const isSuperAdmin = profile?.role === 'super_admin';
  const isManager = profile?.role === 'manager';
  const isSystemStaff = isSuperAdmin || isManager;
  const role = profile?.role || 'teacher';
  
  // Dynamic module configuration
  const modules = React.useMemo(() => {
    console.log('Layout: Recomputing modules, madrasah:', madrasah);
    let config = madrasah?.config_json as any;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch (e) {
        config = {};
      }
    }
    const configObj: any = (typeof config === 'object' && config !== null) ? config : {};
    
    const result = {
      modules: {
        attendance: configObj.modules?.attendance ?? true,
        results: configObj.modules?.results ?? true,
        admit_card: configObj.modules?.admit_card ?? true,
        seat_plan: configObj.modules?.seat_plan ?? true,
        accounting: configObj.modules?.accounting ?? true,
        library: configObj.modules?.library ?? false,
        academic_year_promotion: configObj.modules?.academic_year_promotion ?? true,
        voice_broadcast: configObj.modules?.voice_broadcast ?? true,
        sms: configObj.modules?.sms ?? true,
        messages: configObj.modules?.messages ?? true,
        class_routine: configObj.modules?.class_routine ?? false,
        certificates: configObj.modules?.certificates ?? true,
        id_cards: configObj.modules?.id_cards ?? false,
        exam_routine: configObj.modules?.exam_routine ?? true,
        live_chat: configObj.modules?.live_chat === true || isSuperAdmin,
        question_bank: configObj.modules?.question_bank === true || isSuperAdmin,
        hifz_tracker: configObj.modules?.hifz_tracker === true || isSuperAdmin,
        hostel_management: configObj.modules?.hostel_management === true || isSuperAdmin,
        qr_attendance: configObj.modules?.qr_attendance === true || isSuperAdmin,
      },
      result_engine: configObj.result_engine || 'school',
      result_system: configObj.result_system || 'grading',
      attendance_type: configObj.attendance_type || 'daily',
      fee_structure: configObj.fee_structure || 'monthly',
      ui_mode: configObj.ui_mode || 'madrasah'
    } as any;
    console.log('Layout: Computed modules:', result);
    return result;
  }, [madrasah]) as any;

  const canAccess = (module: string) => {
    if (isSuperAdmin) return true;
    
    // For managers, check their specific permissions for system views
    if (isManager) {
      if (module === 'dashboard') return !!profile?.permissions?.dashboard;
      if (module === 'institutions') return !!profile?.permissions?.institutions;
      if (module === 'approvals') return !!profile?.permissions?.approvals;
      if (module === 'tutorials') return !!profile?.permissions?.tutorials;
      if (module === 'voice-service' || module === 'voice_dashboard') return !!profile?.permissions?.voice_dashboard || !!profile?.permissions?.can_use_voice_call;
      return false;
    }
    
    // For regular admins, check module permissions
    const moduleMap: Record<string, boolean> = {
      'dashboard': true,
      'attendance': modules.modules.attendance,
      'exams': modules.modules.results,
      'accounting': modules.modules.accounting,
      'library': modules.modules.library,
      'sms-voice-menu': modules.modules.sms || modules.modules.voice_broadcast,
      'teachers': true,
      'classes': true,
      'students': true,
      'settings': true,
      'academic-year': true,
      'class-routine': modules.modules.class_routine,
      'certificates': modules.modules.certificates,
      'donations': modules.modules.accounting,
      'hostel-management': modules.modules.hostel_management
    };

    return moduleMap[module] ?? true;
  };

  const fetchDynamicNotifications = async () => {
    if (!madrasah?.id) return;
    const newNotifications: AppNotification[] = [];
    if (madrasah.sms_balance < 50) {
      newNotifications.push({ id: 'low-bal', title: t('low_balance_title', lang), desc: t('low_balance_msg', lang), type: 'error', time: 'Active' });
    }
    setNotifications(newNotifications);
  };

  useEffect(() => { if (showNotifications) fetchDynamicNotifications(); }, [showNotifications, madrasah?.id]);

  const hasPermission = (perm: keyof NonNullable<Profile['permissions']>) => {
    if (isSuperAdmin || role === 'madrasah_admin' || role === 'manager') return true;
    return !!profile?.permissions?.[perm];
  };

  const isTabActive = (tab: string) => {
    if (tab === 'home' && currentView === 'home') return true;
    if (tab === 'account' && (currentView === 'account' || currentView === 'teacheraccount' || currentView === 'super-account' || currentView === 'admin-tutorials' || currentView === 'tutorials' || currentView === 'academic-documents' || currentView === 'academic-calendar' || currentView === 'profile-settings' || currentView === 'automation-permissions')) return true;
    if (tab === 'voice-service' && currentView === 'admin-voice-service') return true;
    if (tab === 'list' && (currentView === 'admin-panel' || currentView === 'admin-institutions')) return true;
    if (tab === 'institutions' && currentView === 'admin-institutions') return true;
    if (tab === 'dashboard' && currentView === 'admin-dashboard') return true;
    if (tab === 'approvals' && currentView === 'admin-approvals') return true;
    if (tab === 'accounting' && currentView === 'accounting') return true;
    if (tab === 'donations' && currentView === 'donations') return true;
    if (tab === 'attendance' && currentView === 'attendance') return true;
    if (tab === 'exams' && currentView === 'exams') return true;
    if (tab === 'wallet' && currentView === 'wallet-sms') return true;
    if (tab === 'voice-broadcast' && currentView === 'voice-broadcast') return true;
    if (tab === 'sms-voice-menu' && currentView === 'sms-voice-menu') return true;
    if (tab === 'teachers' && currentView === 'teachers') return true;
    if (tab === 'classes' && (currentView === 'classes' || currentView === 'students' || currentView === 'student-details' || currentView === 'student-form')) return true;
    if (tab === 'certificates' && currentView === 'certificates') return true;
    if (tab === 'admission-form' && currentView === 'admission-form') return true;
    if (tab === 'library' && currentView === 'library') return true;
    if (tab === 'class-routine' && currentView === 'class-routine') return true;
    if (tab === 'id-cards' && currentView === 'id-cards') return true;
    if (tab === 'messages' && currentView === 'messages') return true;
    if (tab === 'data-management' && currentView === 'data-management') return true;
    if (tab === 'academic-year' && currentView === 'academic-year') return true;
    if (tab === 'question-builder' && currentView === 'question-builder') return true;
    if (tab === 'hostel-management' && currentView === 'hostel-management') return true;
    return false;
  };

  const activeColor = '#2563EB';
  const inactiveColor = '#94A3B8';

  return (
    <div className={`flex flex-col md:flex-row w-full h-full relative overflow-hidden ${(role === 'parent' || madrasah?.theme === 'dark') ? 'bg-[#0F172A] text-white' : 'bg-[#EBF5FF]'}`}>
      
      {/* Desktop Sidebar */}
      {role !== 'parent' && (
        <aside className={`hidden md:flex print:hidden no-print flex-col md:w-64 lg:w-72 border-r z-20 shrink-0 ${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-blue-100'}`}>
          <div className="h-20 px-5 flex items-center gap-3.5 border-b border-inherit shrink-0">
          <div className="relative shrink-0">
            <div className={`w-11 h-11 rounded-full flex items-center justify-center shadow-sm border overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
              {isSystemStaff ? (
                <ShieldCheck size={24} className="text-[#2563EB]" />
              ) : (
                <div className="w-full h-full flex items-center justify-center relative">
                  {madrasah?.logo_url && (
                    <img
                      src={madrasah.logo_url}
                      className="w-full h-full object-contain"
                      alt="Logo"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        const fb = e.currentTarget.parentElement?.querySelector('.fallback-logo-icon');
                        if (fb) (fb as HTMLElement).style.display = 'flex';
                      }}
                    />
                  )}
                  <BookOpen size={24} className={`text-[#2563EB] fallback-logo-icon ${madrasah?.logo_url ? 'hidden' : 'flex'}`} />
                </div>
              )}
            </div>
            <div className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 ${madrasah?.theme === 'dark' ? 'border-slate-900' : 'border-white'} ${isOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]'}`}></div>
          </div>
          <div className="min-w-0 flex-1">
            <h1 className={`text-base font-black leading-snug tracking-tight font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'}`}>
              {isSystemStaff ? (lang === 'bn' ? (isSuperAdmin ? 'সুপার অ্যাডমিন' : 'ম্যানেজার') : (isSuperAdmin ? 'Super Admin' : 'Manager')) : (madrasah?.name || (madrasah?.institution_type === 'school' ? 'Deenora' : 'Deenora'))}
            </h1>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mt-0.5 font-noto truncate">
              {role === 'super_admin' ? 'Super Admin Portal' : role === 'manager' ? 'Manager Portal' : role === 'teacher' ? 'Teacher Portal' : role === 'accountant' ? 'Accounts Portal' : 'Admin Portal'}
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
          {isSystemStaff ? (
            <>
              {canAccess('dashboard') && (
                <button onClick={() => setView('admin-dashboard')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('dashboard') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <BarChart3 size={22} strokeWidth={isTabActive('dashboard') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('dashboard', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {canAccess('institutions') && (
                <button onClick={() => setView('admin-panel')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('list') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <Users size={22} strokeWidth={isTabActive('list') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'প্রতিষ্ঠান' : 'Institutions'}</span>
                </button>
              )}
              {canAccess('approvals') && (
                <button onClick={() => setView('admin-approvals')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('approvals') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <CreditCard size={22} strokeWidth={isTabActive('approvals') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('approvals', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {canAccess('sms') && (
                <button onClick={() => setView('sms-voice-menu')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('sms-voice-menu') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <MessageSquare size={22} strokeWidth={isTabActive('sms-voice-menu') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('sms_voice', lang)}</span>
                </button>
              )}
              {canAccess('voice-service') && (
                <button onClick={() => setView('admin-voice-service')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('voice-service') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <Radio size={22} strokeWidth={isTabActive('voice-service') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'ভয়েস গেটওয়ে' : 'Voice Gateway'}</span>
                </button>
              )}
              <button onClick={() => setView(isSystemStaff ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('account') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                <User size={22} strokeWidth={isTabActive('account') ? 2.5 : 2} />
                <span className="text-sm font-bold font-noto">{t('account', lang, madrasah?.institution_type)}</span>
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setView('home')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('home') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                <Home size={22} strokeWidth={isTabActive('home') ? 2.5 : 2} />
                <span className="text-sm font-bold font-noto">{t('home', lang, madrasah?.institution_type)}</span>
              </button>
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_students') || hasPermission('can_view_students_only')) && (
                <button onClick={() => setView('classes')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('classes') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <BookOpen size={22} strokeWidth={isTabActive('classes') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('menu_students', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_send_sms') || hasPermission('can_use_voice_call')) && (modules.modules.sms !== false || modules.modules.voice_broadcast) && (
                <button 
                  onClick={() => {
                    if (modules.modules.sms !== false && modules.modules.voice_broadcast) {
                      setView('sms-voice-menu');
                    } else if (modules.modules.sms !== false) {
                      setView('wallet-sms');
                    } else if (modules.modules.voice_broadcast) {
                      setView('voice-broadcast');
                    }
                  }} 
                  className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('wallet') || isTabActive('voice-broadcast') || isTabActive('sms-voice-menu') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}
                >
                  <MessageSquare size={22} strokeWidth={isTabActive('wallet') || isTabActive('voice-broadcast') || isTabActive('sms-voice-menu') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">
                    {modules.modules.sms !== false && modules.modules.voice_broadcast ? t('sms_voice', lang) : modules.modules.sms !== false ? t('sms', lang) : t('voice', lang)}
                  </span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_attendance') || (hasPermission('can_use_qr_attendance') && modules.modules.qr_attendance)) && modules.modules.attendance && (
                <button onClick={() => setView('attendance')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('attendance') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <ClipboardList size={22} strokeWidth={isTabActive('attendance') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('menu_attendance', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || role === 'accountant' || hasPermission('can_manage_accounting') || hasPermission('can_view_accounting_only') || hasPermission('can_view_reports')) && modules.modules.accounting && (
                <button onClick={() => setView('accounting')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('accounting') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <Banknote size={22} strokeWidth={isTabActive('accounting') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('menu_accounting', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_library')) && modules.modules.library && (
                <button onClick={() => setView('library')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('library') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <Library size={22} strokeWidth={isTabActive('library') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'লাইব্রেরী' : 'Library'}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || role === 'accountant' || hasPermission('can_manage_hostel') || hasPermission('is_hostel_kitchen')) && modules.modules.hostel_management && (
                <button onClick={() => setView('hostel-management')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('hostel-management') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <BedDouble size={22} strokeWidth={isTabActive('hostel-management') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'হোস্টেল ও আবাসিক' : 'Hostel'}</span>
                </button>
              )}
              {modules.modules.messages && (isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_send_messages') || hasPermission('can_manage_homework')) && (
                <button onClick={() => setView('messages')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('messages') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <MessageCircle size={22} strokeWidth={isTabActive('messages') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">বার্তা</span>
                </button>
              )}
              {(isSuperAdmin || modules.modules.live_chat) && (
                <button onClick={() => setView('chat')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('chat') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-emerald-400' : 'bg-emerald-50 text-emerald-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <MessageSquareText size={22} strokeWidth={isTabActive('chat') ? 2.5 : 2} className="text-emerald-500" />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'লাইভ চ্যাট' : 'Live Chat'}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_results') || hasPermission('can_manage_exams') || hasPermission('can_view_results_only')) && modules.modules.results && (
                <button onClick={() => setView('exams')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('exams') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <GraduationCap size={22} strokeWidth={isTabActive('exams') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{t('menu_exams', lang, madrasah?.institution_type)}</span>
                </button>
              )}
              {(isSuperAdmin || (modules.modules.question_bank && (role === 'madrasah_admin' || role === 'teacher' || hasPermission('can_manage_exams')))) && (
                <button onClick={() => setView('question-builder')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('question-builder') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <FileQuestion size={22} strokeWidth={isTabActive('question-builder') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'প্রশ্নপত্র মেকার' : 'Question Maker'}</span>
                </button>
              )}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_students')) && hasAdmissionFormAccess(madrasah, isSuperAdmin) && (
                <button onClick={() => setView('admission-form')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('admission-form') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-white hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                  <FileText size={22} strokeWidth={isTabActive('admission-form') ? 2.5 : 2} />
                  <span className="text-sm font-bold font-noto">{lang === 'bn' ? 'ভর্তি ফরম' : 'Admission Form'}</span>
                </button>
              )}
              <button onClick={() => setView(role === 'teacher' ? 'teacheraccount' : 'account')} className={`flex items-center gap-4 p-4 rounded-2xl transition-all w-full ${isTabActive('account') ? (madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400' : 'bg-slate-50 text-blue-700') : (madrasah?.theme === 'dark' ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700')}`}>
                <User size={22} strokeWidth={isTabActive('account') ? 2.5 : 2} />
                <span className="text-sm font-bold font-noto">{t('account', lang, madrasah?.institution_type)}</span>
              </button>
            </>
          )}
        </nav>
      </aside>
      )}

      <div className="flex flex-col flex-1 w-full h-full relative overflow-hidden">
        {/* Mobile Header */}
        {role !== 'parent' && currentView !== 'question-builder' && (
          <header className={`md:hidden flex-none px-6 pt-[calc(env(safe-area-inset-top)+8px)] pb-3 flex items-center justify-between relative z-10 ${madrasah?.theme === 'dark' ? 'bg-slate-900/80 border-slate-800' : 'bg-[#EBF5FF]/80 border-blue-100'} backdrop-blur-md border-b`}>
            <div className="flex items-center gap-4 flex-1 min-w-0">
            <div className="relative shrink-0">
              <div className={`w-11 h-11 rounded-full flex items-center justify-center shadow-sm border overflow-hidden ${madrasah?.theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                {isSystemStaff ? (
                  <ShieldCheck size={24} className="text-[#2563EB]" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center relative">
                    {madrasah?.logo_url && (
                      <img
                        src={madrasah.logo_url}
                        className="w-full h-full object-contain"
                        alt="Logo"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                          const fb = e.currentTarget.parentElement?.querySelector('.fallback-logo-mob');
                          if (fb) (fb as HTMLElement).style.display = 'flex';
                        }}
                      />
                    )}
                    <BookOpen size={22} className={`text-[#2563EB] fallback-logo-mob ${madrasah?.logo_url ? 'hidden' : 'flex'}`} />
                  </div>
                )}
              </div>
              <div className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 ${madrasah?.theme === 'dark' ? 'border-slate-900' : 'border-white'} ${isOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]' : 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]'}`}></div>
            </div>
            <div className="min-w-0 flex-1">
              <h1 className={`text-[15px] font-black leading-[1.2] tracking-tight font-noto truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'}`}>
                {isSystemStaff ? (lang === 'bn' ? (isSuperAdmin ? 'সুপার অ্যাডমিন' : 'ম্যানেজার') : (isSuperAdmin ? 'Super Admin' : 'Manager')) : (madrasah?.name || 'Deenora')}
              </h1>
              <p className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em] font-noto mt-0.5">
                {role === 'super_admin' ? 'Super Admin Portal' : role === 'manager' ? 'Manager Portal' : role === 'teacher' ? 'Teacher Portal' : role === 'accountant' ? 'Accounts Portal' : 'Admin Portal'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={hardReload} className="flex items-center gap-1.5 px-3 py-2 rounded-2xl active:scale-95 transition-all shadow-md shadow-blue-500/30 bg-gradient-to-br from-[#4facfe] to-[#0082ff] text-white">
              <RefreshCw size={16} strokeWidth={2.5} />
              <span className="text-[11px] font-bold font-noto tracking-wider">{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>
          </div>
        </header>
        )}

        {/* Desktop Top Bar */}
        {role !== 'parent' && currentView !== 'question-builder' && (
          <header className={`hidden md:flex print:hidden no-print flex-none h-20 px-6 lg:px-8 items-center justify-between gap-4 relative z-30 border-b ${madrasah?.theme === 'dark' ? 'bg-slate-900/80 border-slate-800' : 'bg-[#EBF5FF]/80 border-blue-100'} backdrop-blur-md`}>
            <div className="min-w-0 flex-1 flex items-center gap-3">
              <h1 className={`text-base lg:text-lg font-black font-noto tracking-tight truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#1E293B]'}`}>
                {isSystemStaff ? (lang === 'bn' ? (isSuperAdmin ? 'সুপার অ্যাডমিন' : 'ম্যানেজার') : (isSuperAdmin ? 'Super Admin' : 'Manager')) : (madrasah?.name || 'Deenora')}
              </h1>
            </div>
          <div className="flex items-center gap-2.5 lg:gap-3 shrink-0">
            {!isSystemStaff && madrasah && onSwitchBranch && (
              <BranchSwitcher
                madrasah={madrasah}
                lang={lang}
                activeBranchId={activeBranchId || null}
                onSwitchBranch={onSwitchBranch}
                align="right"
              />
            )}
            <button onClick={hardReload} className="flex items-center gap-2 px-4 py-2.5 rounded-2xl active:scale-95 transition-all shadow-md shadow-blue-500/30 hover:shadow-lg hover:shadow-blue-500/40 bg-gradient-to-br from-[#4facfe] to-[#0082ff] text-white hover:brightness-110 shrink-0 whitespace-nowrap">
              <RefreshCw size={18} strokeWidth={2.5} />
              <span className="text-xs font-bold font-noto tracking-wider">{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>
          </div>
        </header>
        )}

        {(currentView === 'home' || currentView === 'admin-dashboard') && role !== 'parent' && <MultiCalendarHeader madrasah={madrasah} />}

        {isHistoricalMode && selectedYear && (
          <div
            className={`sticky top-0 z-40 flex-none print:hidden no-print border-b shadow-lg px-4 md:px-6 lg:px-8 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 text-xs font-bold animate-in slide-in-from-top duration-300 text-white ${
              isArchivedEditUnlocked
                ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-amber-500 border-emerald-300/40'
                : 'bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 border-amber-300/40'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center shrink-0">
                <AlertTriangle size={15} className="text-white animate-pulse" />
              </div>
              <div className="min-w-0">
                <p className="font-noto font-black text-xs sm:text-[13px] leading-snug text-white drop-shadow-xs">
                  {isArchivedEditUnlocked
                    ? lang === 'bn'
                      ? `🔓 পুরনো শিক্ষাবর্ষ (${selectedYear.year_name}) — সাময়িক এডিট মোড চালু আছে!`
                      : `🔓 Archived Academic Year (${selectedYear.year_name}) — Temporary Edit Mode Active!`
                    : lang === 'bn'
                      ? `🔒 আপনি পুরনো শিক্ষাবর্ষ (${selectedYear.year_name})-এ আছেন (রিড-অনলি মোড)`
                      : `🔒 You are viewing archived academic year (${selectedYear.year_name}) (Read-Only Mode)`}
                </p>
                <p className="hidden sm:block font-noto text-[10px] font-bold text-white/95">
                  {isArchivedEditUnlocked
                    ? lang === 'bn'
                      ? 'জরুরি আপডেট শেষে অনুগ্রহ করে আবার লক করুন অথবা বর্তমান শিক্ষাবর্ষে ফিরে যান।'
                      : 'Please re-lock or return to the active academic year once your update is complete.'
                    : lang === 'bn'
                      ? 'সকল হিসাব, রেজাল্ট, মার্কশিট ও হাজিরা রিপোর্ট দেখা এবং PDF ডাউনলোড করা যাবে। কোনো তথ্য পরিবর্তন বন্ধ রয়েছে।'
                      : 'All accounts, results, marksheets, attendance reports, and PDF downloads remain available. Editing is locked.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isArchivedEditUnlocked ? (
                <>
                  {(role === 'madrasah_admin' || isSuperAdmin || isManager) && onUnlockArchivedEdit && (
                    <button
                      type="button"
                      onClick={() => setShowUnlockConfirmModal(true)}
                      className="px-3 py-2 bg-slate-900/85 hover:bg-slate-900 text-amber-200 rounded-xl text-[11px] sm:text-xs font-black font-noto shrink-0 transition-all active:scale-95 shadow-md flex items-center gap-1.5 cursor-pointer border border-white/20"
                    >
                      <span>{lang === 'bn' ? '🔒 সাময়িক এডিট আনলক করুন' : '🔒 Unlock Temporary Edit'}</span>
                    </button>
                  )}
                  {onReturnToCurrentYear && (
                    <button
                      type="button"
                      onClick={onReturnToCurrentYear}
                      className="px-3.5 py-2 bg-white text-rose-600 hover:bg-amber-50 rounded-xl text-[11px] sm:text-xs font-black font-noto shrink-0 transition-all active:scale-95 shadow-md flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={13} className="shrink-0" />
                      <span>
                        {lang === 'bn'
                          ? activeYear?.year_name
                            ? `${activeYear.year_name}-এ ফিরে যান ↩️`
                            : 'বর্তমান শিক্ষাবর্ষে ফিরে যান ↩️'
                          : activeYear?.year_name
                            ? `Return to ${activeYear.year_name} ↩️`
                            : 'Return to Active Year ↩️'}
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  {onLockArchivedEdit && (
                    <button
                      type="button"
                      onClick={onLockArchivedEdit}
                      className="px-3 py-2 bg-slate-900/85 hover:bg-slate-900 text-white rounded-xl text-[11px] sm:text-xs font-black font-noto shrink-0 transition-all active:scale-95 shadow-md flex items-center gap-1.5 cursor-pointer border border-white/25"
                    >
                      <span>{lang === 'bn' ? '🔒 আবার লক করুন (Read-Only)' : '🔒 Re-Lock (Read-Only)'}</span>
                    </button>
                  )}
                  {onReturnToCurrentYear && (
                    <button
                      type="button"
                      onClick={onReturnToCurrentYear}
                      className="px-3.5 py-2 bg-white text-emerald-700 hover:bg-emerald-50 rounded-xl text-[11px] sm:text-xs font-black font-noto shrink-0 transition-all active:scale-95 shadow-md flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={13} className="shrink-0" />
                      <span>
                        {lang === 'bn'
                          ? activeYear?.year_name
                            ? `${activeYear.year_name}-এ ফিরে যান ↩️`
                            : 'বর্তমান শিক্ষাবর্ষে ফিরে যান ↩️'
                          : activeYear?.year_name
                            ? `Return to ${activeYear.year_name} ↩️`
                            : 'Return to Active Year ↩️'}
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {showUnlockConfirmModal && isHistoricalMode && selectedYear && (
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200 print:hidden no-print">
            <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="px-5 py-4 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center shrink-0 text-lg">
                  🔓
                </div>
                <h3 className="font-noto font-black text-sm sm:text-base leading-snug">
                  {lang === 'bn'
                    ? `পুরনো শিক্ষাবর্ষ (${selectedYear.year_name}) সাময়িক এডিট আনলক`
                    : `Unlock Temporary Edit for ${selectedYear.year_name}`}
                </h3>
              </div>
              <div className="p-5 space-y-3 text-xs sm:text-[13px] font-noto font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">
                {lang === 'bn' ? (
                  <>
                    <p>
                      • আনলক করলে আপনি {selectedYear.year_name} শিক্ষাবর্ষের শিক্ষার্থীর তথ্য, বকেয়া ফি আদায়, আয়-ব্যয় এন্ট্রি, হাজিরা এবং পরীক্ষার নম্বর সংশোধন করতে পারবেন।
                    </p>
                    <p>
                      • প্রমোট হওয়া শিক্ষার্থীদের বর্তমান সক্রিয় শিক্ষাবর্ষের ({activeYear?.year_name || 'বর্তমান'}) ক্লাস বা রোল অপরিবর্তিত ও নিরাপদ থাকবে।
                    </p>
                    <p>
                      • কাজ শেষে &quot;আবার লক করুন&quot; বাটনে ক্লিক করলে অথবা বর্তমান শিক্ষাবর্ষে ফিরে গেলে এটি স্বয়ংক্রিয়ভাবে আবার লক হয়ে যাবে।
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      • Unlocking allows you to edit student info, collect due fees, record ledger entries, update attendance, and correct exam marks for {selectedYear.year_name}.
                    </p>
                    <p>
                      • Promoted students&apos; current active academic year ({activeYear?.year_name || 'Active'}) class and roll assignments remain completely safe and unchanged.
                    </p>
                    <p>
                      • It will automatically re-lock when you click &quot;Re-Lock&quot; or return to the active academic year.
                    </p>
                  </>
                )}
              </div>
              <div className="px-5 pb-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowUnlockConfirmModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-noto font-black text-xs hover:bg-slate-50 dark:hover:bg-slate-800 transition-all cursor-pointer"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowUnlockConfirmModal(false);
                    onUnlockArchivedEdit?.();
                  }}
                  className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-noto font-black text-xs shadow-md transition-all active:scale-95 cursor-pointer"
                >
                  {lang === 'bn' ? 'হ্যাঁ, সাময়িক আনলক করুন' : 'Yes, Unlock Temporarily'}
                </button>
              </div>
            </div>
          </div>
        )}

        <main className={`flex-1 w-full ${currentView === 'question-builder' ? 'p-0 overflow-hidden flex flex-col h-[100dvh] md:h-auto' : `overflow-y-auto custom-scrollbar ${(role === 'parent' || currentView === 'chat') ? 'p-0' : 'px-5 md:px-6 lg:px-8 pt-4 pb-[calc(11rem+env(safe-area-inset-bottom,0px))] md:pb-8'}`}`}>
          {children}
        </main>

        {/* Mobile Bottom Nav */}
        {role !== 'parent' && currentView !== 'question-builder' && !(currentView === 'chat' && isMobileChatActive) && (
          <div 
            className="fixed md:hidden bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 w-[98%] sm:w-[95%] max-w-lg z-[200]"
            style={{ bottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <nav className={`backdrop-blur-[25px] border py-2 sm:py-2.5 rounded-[2.5rem] shadow-2xl flex justify-between items-end px-1 sm:px-2 overflow-visible relative gap-0.5 sm:gap-1 ${madrasah?.theme === 'dark' ? 'bg-slate-900/95 border-slate-800' : 'bg-white/95 border-slate-200'}`}>

          {isSystemStaff ? (
            <>
              {canAccess('dashboard') && (
                <button 
                  onClick={() => setView('admin-dashboard')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('dashboard') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <BarChart3 size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('dashboard', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <BarChart3 size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('dashboard', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {canAccess('institutions') && (
                <button 
                  onClick={() => setView('admin-panel')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('list') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <Users size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {lang === 'bn' ? 'প্রতিষ্ঠান' : 'Institutions'}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <Users size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {lang === 'bn' ? 'প্রতিষ্ঠান' : 'Institutions'}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {canAccess('approvals') && (
                <button 
                  onClick={() => setView('admin-approvals')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('approvals') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <CreditCard size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('approvals', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <CreditCard size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('approvals', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {isSystemStaff && (
                <>
                  <button 
                    onClick={() => setView('sms-voice-menu')} 
                    className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                  >
                    {isTabActive('sms-voice-menu') ? (
                      <div className="flex flex-col items-center max-w-full">
                        <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                          madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                        }`}>
                          <MessageSquare size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                        </div>
                        <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                          {lang === 'bn' ? 'এসএমএস' : 'SMS'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-0.5 max-w-full">
                        <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                          <MessageSquare size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                        </div>
                        <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                          {lang === 'bn' ? 'এসএমএস' : 'SMS'}
                        </span>
                      </div>
                    )}
                  </button>

                  {(isSuperAdmin || canAccess('voice-service')) && (
                    <button 
                      onClick={() => setView('admin-voice-service')} 
                      className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                    >
                      {isTabActive('voice-service') ? (
                        <div className="flex flex-col items-center max-w-full">
                          <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                            madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                          }`}>
                            <Radio size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                          </div>
                          <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                            {lang === 'bn' ? 'ভয়েস' : 'Voice'}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-0.5 max-w-full">
                          <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                            <Radio size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                          </div>
                          <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                            {lang === 'bn' ? 'ভয়েস' : 'Voice'}
                          </span>
                        </div>
                      )}
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {/* Home */}
              <button 
                onClick={() => setView('home')} 
                className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
              >
                {isTabActive('home') ? (
                  <div className="flex flex-col items-center max-w-full">
                    <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                      madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                    }`}>
                      <Home size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                    </div>
                    <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                      {t('home', lang, madrasah?.institution_type)}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-0.5 max-w-full">
                    <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                      <Home size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                    </div>
                    <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                      {t('home', lang, madrasah?.institution_type)}
                    </span>
                  </div>
                )}
              </button>

              {/* Students / Classes */}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_students') || hasPermission('can_view_students_only')) && (
                <button 
                  onClick={() => setView('classes')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('classes') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <BookOpen size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('menu_students', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <BookOpen size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('menu_students', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {/* SMS & Voice */}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_send_sms') || hasPermission('can_use_voice_call')) && (modules.modules.sms !== false || modules.modules.voice_broadcast) && (
                <button 
                  onClick={() => {
                    if (modules.modules.sms !== false && modules.modules.voice_broadcast) {
                      setView('sms-voice-menu');
                    } else if (modules.modules.sms !== false) {
                      setView('wallet-sms');
                    } else if (modules.modules.voice_broadcast) {
                      setView('voice-broadcast');
                    }
                  }} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('wallet') || isTabActive('voice-broadcast') || isTabActive('sms-voice-menu') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <MessageSquare size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {modules.modules.sms !== false && modules.modules.voice_broadcast ? t('sms_voice', lang) : modules.modules.sms !== false ? t('sms', lang) : t('voice', lang)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <MessageSquare size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {modules.modules.sms !== false && modules.modules.voice_broadcast ? t('sms_voice', lang) : modules.modules.sms !== false ? t('sms', lang) : t('voice', lang)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {/* Attendance */}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_attendance') || (hasPermission('can_use_qr_attendance') && modules.modules.qr_attendance)) && modules.modules.attendance && (
                <button 
                  onClick={() => setView('attendance')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('attendance') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <ClipboardList size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('menu_attendance', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <ClipboardList size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('menu_attendance', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {/* Accounting */}
              {(isSuperAdmin || role === 'madrasah_admin' || role === 'accountant' || hasPermission('can_manage_accounting') || hasPermission('can_view_accounting_only') || hasPermission('can_view_reports')) && modules.modules.accounting && (
                <button 
                  onClick={() => setView('accounting')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('accounting') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <Banknote size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('menu_accounting', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <Banknote size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('menu_accounting', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {/* Library */}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_library')) && modules.modules.library && (
                <button 
                  onClick={() => setView('library')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('library') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <Library size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {lang === 'bn' ? 'লাইব্রেরী' : 'Library'}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <Library size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {lang === 'bn' ? 'লাইব্রেরী' : 'Library'}
                      </span>
                    </div>
                  )}
                </button>
              )}

              {/* Exams */}
              {(isSuperAdmin || role === 'madrasah_admin' || hasPermission('can_manage_results') || hasPermission('can_manage_exams') || hasPermission('can_view_results_only')) && modules.modules.results && (
                <button 
                  onClick={() => setView('exams')} 
                  className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
                >
                  {isTabActive('exams') ? (
                    <div className="flex flex-col items-center max-w-full">
                      <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                        madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                      }`}>
                        <GraduationCap size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                        {t('menu_exams', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-0.5 max-w-full">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                        <GraduationCap size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                      </div>
                      <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                        {t('menu_exams', lang, madrasah?.institution_type)}
                      </span>
                    </div>
                  )}
                </button>
              )}
            </>
          )}
          
          {/* Account */}
          <button 
            onClick={() => setView(isSystemStaff ? 'super-account' : (role === 'teacher' ? 'teacheraccount' : 'account'))} 
            className="relative flex flex-col items-center justify-end flex-1 min-w-0 cursor-pointer group py-0.5 px-0.5"
          >
            {isTabActive('account') ? (
              <div className="flex flex-col items-center max-w-full">
                <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center -mt-5 sm:-mt-6 mb-0.5 transition-all duration-300 shadow-lg border relative z-10 ${
                  madrasah?.theme === 'dark' ? 'bg-slate-800 text-blue-400 border-slate-700 shadow-black/60 ring-2 sm:ring-4 ring-slate-900' : 'bg-white text-[#2563EB] border-blue-100 shadow-blue-600/20 ring-2 sm:ring-4 ring-white'
                }`}>
                  <User size={19} strokeWidth={2.5} className="sm:w-[21px] sm:h-[21px] animate-in zoom-in-75 duration-200" />
                </div>
                <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-black font-noto tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-blue-400' : 'text-[#2563EB]'}`}>
                  {t('account', lang, madrasah?.institution_type)}
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-0.5 max-w-full">
                <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center">
                  <User size={18} strokeWidth={1.8} className={`sm:w-[20px] sm:h-[20px] ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`} />
                </div>
                <span className={`text-[8.5px] xs:text-[9px] sm:text-[9.5px] font-bold font-noto tracking-tighter sm:tracking-tight whitespace-nowrap opacity-80 truncate max-w-full ${madrasah?.theme === 'dark' ? 'text-slate-500' : 'text-slate-400'}`}>
                  {t('account', lang, madrasah?.institution_type)}
                </span>
              </div>
            )}
          </button>

        </nav>
      </div>
      )}

      </div>

      {showNotifications && (
        <div className="fixed inset-0 bg-[#080A12]/60 backdrop-blur-xl z-[9999] flex items-start justify-center p-4 pt-12">
           <div className={`${madrasah?.theme === 'dark' ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full max-w-sm rounded-[3rem] shadow-2xl border overflow-hidden flex flex-col max-h-[80vh]`}>
              <div className={`p-6 border-b flex items-center justify-between shrink-0 ${madrasah?.theme === 'dark' ? 'border-slate-800' : 'border-slate-50'}`}>
                 <h3 className={`text-xl font-black font-noto tracking-tight ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#2E0B5E]'}`}>{t('notifications', lang)}</h3>
                 <button onClick={() => setShowNotifications(false)} className={`w-9 h-9 rounded-xl flex items-center justify-center ${madrasah?.theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-slate-50 text-slate-400'}`}><X size={18} /></button>
              </div>
              <div className="p-4 space-y-3 overflow-y-auto flex-1">
                 {notifications.length > 0 ? notifications.map(n => (
                    <div key={n.id} className={`p-4 rounded-2xl border flex gap-4 ${madrasah?.theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-100'}`}>
                       <div className="w-10 h-10 bg-red-50 text-red-500 rounded-xl flex items-center justify-center shrink-0"><AlertTriangle size={18} /></div>
                       <div className="min-w-0 flex-1">
                          <h4 className={`text-[13px] font-black truncate ${madrasah?.theme === 'dark' ? 'text-white' : 'text-[#2E0B5E]'}`}>{n.title}</h4>
                          <p className={`text-[11px] font-bold font-noto leading-relaxed ${madrasah?.theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>{n.desc}</p>
                       </div>
                    </div>
                 )) : <div className="py-12 text-center text-slate-400 text-xs font-black uppercase">No Alerts</div>}
              </div>
           </div>
        </div>
      )}
    </div>
  );
};

export default Layout;
