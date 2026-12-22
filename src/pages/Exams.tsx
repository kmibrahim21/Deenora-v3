
import React, { useState, useEffect } from 'react';
import { Institution, Language, UserRole, Profile } from 'types';
import { ResultEngineProvider, useResultEngine } from 'components/results/ResultEngineProvider';
import SchoolResultEngine from 'components/results/engines/school/SchoolResultEngine';
import BefaqResultEngine from 'components/results/engines/befaq/BefaqResultEngine';
import QawmiResultEngine from 'components/results/engines/qawmi/QawmiResultEngine';
import { QuickModelTestManager } from 'components/coaching/QuickModelTestManager';
import { isCoachingInstitution } from 'utils/coachingHelper';

import { AlertCircle, ClipboardList, Sparkles } from 'lucide-react';

interface ExamsProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  role: UserRole;
  activeYear?: any;
  onNavigateToFinalResults?: () => void;
  profile?: Profile | null;
  initialTab?: 'exams' | 'quick_tests';
  archivedReadOnly?: boolean;
  isViewingArchivedYear?: boolean;
}

const ExamsContent: React.FC<ExamsProps> = (props) => {
  const { engine: defaultEngine } = useResultEngine();
  const isCoaching = isCoachingInstitution(props.madrasah);
  const [activeEngineOverride, setActiveEngineOverride] = useState<'school' | 'befaq' | null>(null);
  const [activeClassId, setActiveClassId] = useState<string | null>(null);
  const [coachingTab, setCoachingTab] = useState<'exams' | 'quick_tests'>(
    isCoaching && props.initialTab === 'quick_tests' ? 'quick_tests' : 'exams'
  );

  useEffect(() => {
    if (isCoaching && props.initialTab) {
      setCoachingTab(props.initialTab);
    }
  }, [isCoaching, props.initialTab]);

  const isTeacher = props.role === 'teacher';
  const canManageExams = !isTeacher || Boolean(props.profile?.permissions?.can_manage_results) || Boolean(props.profile?.permissions?.can_manage_exams);
  const canViewResultsOnly = isTeacher && !canManageExams && Boolean(props.profile?.permissions?.can_view_results_only);
  const isResultsReadOnly = canViewResultsOnly || Boolean(props.archivedReadOnly);

  if (!canManageExams && !canViewResultsOnly) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] text-center p-6">
        <AlertCircle size={60} className="text-red-500 mb-4" />
        <h2 className={`text-xl font-black ${props.madrasah?.theme === 'dark' ? 'text-white' : 'text-slate-800'} mb-2`}>
          {props.lang === 'bn' ? 'আপনার অনুমতি নেই' : 'Access Denied'}
        </h2>
        <p className={`text-slate-500 mb-6 ${props.madrasah?.theme === 'dark' ? 'text-slate-400' : ''}`}>
          {props.lang === 'bn' 
            ? 'আপনার এই মডিউলটি ব্যবহার করার অনুমতি নেই। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।' 
            : 'You do not have permission to access this module. Please contact your administrator.'}
        </p>
        <button onClick={props.onBack} className={`px-8 py-3 ${props.madrasah?.theme === 'dark' ? 'bg-slate-700 text-white' : 'bg-slate-800 text-white'} rounded-full font-black`}>
          {props.lang === 'bn' ? 'ফিরে যান' : 'Go Back'}
        </button>
      </div>
    );
  }

  const handleSwitchEngineAndClass = (targetEngine: 'school' | 'befaq', classId: string) => {
    setActiveEngineOverride(targetEngine);
    setActiveClassId(classId);
  };

  const handleClassBack = () => {
    setActiveClassId(null);
    setActiveEngineOverride(null);
  };

  const currentEngine = activeEngineOverride || defaultEngine;

  const renderEngine = () => {
    switch (currentEngine) {
      case 'befaq':
        return (
          <BefaqResultEngine 
            {...props}
            readOnly={isResultsReadOnly}
            initialClassId={activeClassId}
            onSwitchEngineAndClass={handleSwitchEngineAndClass}
            onClassBack={handleClassBack}
          />
        );
      case 'qawmi_custom':
        return <QawmiResultEngine {...props} />;
      case 'school':
      default:
        return (
          <SchoolResultEngine 
            {...props}
            readOnly={isResultsReadOnly}
            initialClassId={activeClassId}
            onSwitchEngineAndClass={handleSwitchEngineAndClass}
            onClassBack={handleClassBack}
          />
        );
    }
  };

  return (
    <>
      {isCoaching && (
        <div
          className={`mx-1 mb-4 p-1.5 rounded-2xl border flex items-center gap-1.5 font-noto ${
            props.madrasah?.theme === 'dark'
              ? 'bg-slate-800 border-slate-700'
              : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <button
            type="button"
            onClick={() => setCoachingTab('exams')}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition active:scale-95 ${
              coachingTab === 'exams'
                ? 'bg-blue-600 text-white shadow-md'
                : props.madrasah?.theme === 'dark'
                  ? 'text-slate-300 hover:bg-slate-700/70'
                  : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ClipboardList size={16} />
            <span>{props.lang === 'bn' ? 'পরীক্ষা ও ফলাফল' : 'Exams & Results'}</span>
          </button>
          <button
            type="button"
            onClick={() => setCoachingTab('quick_tests')}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition active:scale-95 ${
              coachingTab === 'quick_tests'
                ? 'bg-indigo-600 text-white shadow-md'
                : props.madrasah?.theme === 'dark'
                  ? 'text-slate-300 hover:bg-slate-700/70'
                  : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Sparkles size={16} />
            <span>{props.lang === 'bn' ? 'কুইক মডেল টেস্ট' : 'Quick Model Test'}</span>
          </button>
        </div>
      )}

      {isResultsReadOnly && (
        <div className={`mx-2 mb-3 px-4 py-2.5 rounded-2xl border flex items-center gap-2 text-xs sm:text-sm font-black font-noto ${
          props.madrasah?.theme === 'dark'
            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            : 'bg-amber-50 border-amber-200 text-amber-800'
        }`}>
          <span>{props.archivedReadOnly && !canViewResultsOnly ? '🔒' : '👁️'}</span>
          <span>
            {props.archivedReadOnly && !canViewResultsOnly
              ? (props.lang === 'bn'
                  ? `পুরনো শিক্ষাবর্ষ (${props.activeYear?.year_name || ''}) — শুধু দেখার মোড (Read-Only)। ফলাফল ও PDF দেখা যাবে।`
                  : `Archived academic year (${props.activeYear?.year_name || ''}) — Read-Only mode. Results and PDFs remain viewable.`)
              : (props.lang === 'bn'
                  ? 'শুধু দেখার মোড (View Only) — ফলাফল ও মার্কশিট দেখা যাবে, পরিবর্তন বন্ধ আছে'
                  : 'View Only Mode — results and PDFs can be viewed, editing is disabled')}
          </span>
        </div>
      )}

      {isCoaching && coachingTab === 'quick_tests' ? (
        <QuickModelTestManager
          lang={props.lang}
          madrasah={props.madrasah}
          activeYear={props.activeYear}
          readOnly={isResultsReadOnly}
          profile={props.profile}
          role={props.role}
        />
      ) : (
        renderEngine()
      )}
    </>
  );
};

const Exams: React.FC<ExamsProps> = (props) => {
  if (!props.madrasah) return null;

  return (
    <ResultEngineProvider institution={props.madrasah}>
      <ExamsContent {...props} />
    </ResultEngineProvider>
  );
};

export default Exams;
