import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Award, X } from 'lucide-react';
import { toBnDigit } from 'utils/calendarUtils';
import { ResultSheetTemplate } from '../pdf/ResultSheetTemplate';
import { generateResultPDF } from '../../utils/pdfGenerator';

export interface PublicMarksheetSubject {
  id?: string;
  subject_name: string;
  marks_obtained: number;
  full_marks: number;
  pass_marks: number;
  class_highest?: number | null;
  passed: boolean;
  percentage: number;
  letter_grade: string;
  grade_point: number;
  division?: string;
  cq_marks?: number | null;
  mcq_marks?: number | null;
  practical_marks?: number | null;
  ct_marks?: number | null;
  cq_full_marks?: number | null;
  mcq_full_marks?: number | null;
  practical_full_marks?: number | null;
  ct_full_marks?: number | null;
  cq_pass_marks?: number | null;
  mcq_pass_marks?: number | null;
  practical_pass_marks?: number | null;
  ct_pass_marks?: number | null;
  cq_failed?: boolean;
  mcq_failed?: boolean;
  practical_failed?: boolean;
  ct_failed?: boolean;
  is_optional?: boolean;
  pair_with_id?: string | null;
}

export interface PublicMarksheetInstitution {
  name: string;
  address?: string;
  logo_url?: string;
  institute_code?: string;
  institution_type?: string;
  signature_url?: string;
  signature_height?: number;
  student_photo_enabled?: boolean;
  result_system?: 'gpa' | 'division' | 'high_school' | string;
  result_engine?: 'befaq' | 'school' | string;
  optional_subject_total_mode?: 'include' | 'exclude' | 'bonus_above_40';
  principal_name?: string;
  principal_title?: string;
}

export interface PublicResultData {
  student_name: string;
  name_en?: string;
  father_name?: string;
  mother_name?: string;
  roll: number;
  registration_number?: string;
  date_of_birth?: string;
  department?: string;
  photo_url?: string;
  class_name: string;
  academic_year?: string;
  exam_name: string;
  exam_year?: string;
  exam_date?: string;
  result_engine?: 'befaq' | 'school' | string;
  result_system?: 'gpa' | 'division' | 'high_school' | string;
  marks: PublicMarksheetSubject[];
  total_marks: number;
  max_total: number;
  percentage: number;
  is_passed: boolean;
  gpa: string;
  overall_grade: string;
  division: string;
  attendance?: string;
  merit_position: number | null;
  total_class_students?: number;
  verification_code?: string;
  published_at?: string;
  institution?: PublicMarksheetInstitution;
}

export interface PublicMarksheetHandle {
  downloadPdf: (downloadLang?: 'bn' | 'en') => Promise<void>;
  printMarksheet: () => void;
}

interface PublicMarksheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  result: PublicResultData | null;
  fallbackInstitution?: {
    name?: string;
    address?: string;
    logo_url?: string;
    institute_code?: string;
    institution_type?: string;
    principal_name?: string;
    principal_title?: string;
  };
  onDownloadStateChange?: (downloadingLang: 'bn' | 'en' | null) => void;
}

function isSafeImageSrc(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const PublicMarksheetModal = forwardRef<PublicMarksheetHandle, PublicMarksheetModalProps>(
  ({ isOpen, onClose, result, fallbackInstitution, onDownloadStateChange }, ref) => {
    const previewContainerRef = useRef<HTMLDivElement | null>(null);
    const [sheetLang, setSheetLang] = useState<'bn' | 'en'>('bn');
    const [downloadingLang, setDownloadingLang] = useState<'bn' | 'en' | null>(null);
    const [downloadError, setDownloadError] = useState<string | null>(null);
    const [previewScale, setPreviewScale] = useState<number>(1);

    useEffect(() => {
      setDownloadError(null);
    }, [result]);

    useEffect(() => {
      onDownloadStateChange?.(downloadingLang);
    }, [downloadingLang, onDownloadStateChange]);

    // Escape key to close modal
    useEffect(() => {
      if (!isOpen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') onClose();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    // Responsive scale for the fixed 794x1123 existing ResultSheetTemplate inside the modal
    useEffect(() => {
      if (!isOpen) return;
      const el = previewContainerRef.current;
      if (!el) return;

      const updateScale = () => {
        const availableWidth = el.clientWidth;
        if (availableWidth > 0) {
          setPreviewScale(Math.min(1, availableWidth / 794));
        }
      };

      updateScale();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(updateScale);
        ro.observe(el);
        return () => ro.disconnect();
      }
      window.addEventListener('resize', updateScale);
      return () => window.removeEventListener('resize', updateScale);
    }, [isOpen, result]);

    // Map public result payload cleanly to the exact props used by ResultSheetTemplate & generateResultPDF
    const templateProps = useMemo(() => {
      if (!result) return null;
      const src = result.institution;
      const instName = src?.name || fallbackInstitution?.name || 'শিক্ষা প্রতিষ্ঠান';
      const instAddress = src?.address || fallbackInstitution?.address || '';
      const instLogo = src?.logo_url || fallbackInstitution?.logo_url || '';
      const instCode = src?.institute_code || fallbackInstitution?.institute_code || '';
      const instType = src?.institution_type || fallbackInstitution?.institution_type || 'madrasah';
      const resultEngine = result.result_engine || src?.result_engine || 'school';
      const resultSystem =
        result.result_system ||
        src?.result_system ||
        (resultEngine === 'befaq' ? 'division' : 'gpa');
      const isDivisionSystem = resultEngine === 'befaq' || resultSystem === 'division';

      const student = {
        student_name: result.student_name,
        name_en: result.name_en || '',
        father_name: result.father_name || '',
        mother_name: result.mother_name || '',
        roll: result.roll,
        registration_number: result.registration_number || '',
        date_of_birth: result.date_of_birth || '',
        academic_year: result.academic_year || result.exam_year || '',
        photo_url: isSafeImageSrc(result.photo_url) ? result.photo_url : null,
        classes: { class_name: result.class_name || '' },
        class_name: result.class_name || '',
        section: (result as any).section || result.department || '',
        attendance: result.attendance || 'N/A',
        merit_position: result.merit_position ?? '-',
        gpa: isDivisionSystem ? `${result.percentage}%` : result.gpa,
        grade: isDivisionSystem ? result.division : result.overall_grade,
      };

      const exam = {
        exam_name: result.exam_name,
        academic_year: result.academic_year || result.exam_year || '',
        exam_date: result.exam_date || '',
        result_engine: resultEngine,
        is_befaq: resultEngine === 'befaq',
      };

      const marks = (Array.isArray(result.marks) ? result.marks : []).map((m) => ({
        id: m.id,
        subject_name: m.subject_name,
        marks_obtained: m.marks_obtained,
        full_marks: m.full_marks,
        total_marks: m.full_marks,
        pass_marks: m.pass_marks,
        passing_marks: m.pass_marks,
        class_highest:
          m.class_highest !== undefined && m.class_highest !== null ? m.class_highest : '-',
        grade: isDivisionSystem
          ? m.division || (m.passed ? 'মাকবুল' : 'রাসিব')
          : m.letter_grade,
        grade_point: Number.isFinite(m.grade_point) ? m.grade_point.toFixed(2) : '0.00',
        cq_marks: m.cq_marks ?? null,
        mcq_marks: m.mcq_marks ?? null,
        practical_marks: m.practical_marks ?? null,
        ct_marks: m.ct_marks ?? null,
        cq_full_marks: m.cq_full_marks ?? null,
        mcq_full_marks: m.mcq_full_marks ?? null,
        practical_full_marks: m.practical_full_marks ?? null,
        ct_full_marks: m.ct_full_marks ?? null,
        cq_pass_marks: m.cq_pass_marks ?? null,
        mcq_pass_marks: m.mcq_pass_marks ?? null,
        practical_pass_marks: m.practical_pass_marks ?? null,
        ct_pass_marks: m.ct_pass_marks ?? null,
        cq_failed: Boolean(m.cq_failed),
        mcq_failed: Boolean(m.mcq_failed),
        practical_failed: Boolean(m.practical_failed),
        ct_failed: Boolean(m.ct_failed),
        is_optional: Boolean(m.is_optional),
        pair_with_id: m.pair_with_id ?? null,
      }));

      const madrasah = {
        name: instName,
        address: instAddress,
        logo_url: isSafeImageSrc(instLogo) ? instLogo : null,
        institute_code: instCode,
        institution_type: instType,
        config_json: {
          result_system: resultSystem,
          result_engine: resultEngine,
          optional_subject_total_mode: src?.optional_subject_total_mode || 'include',
          signature_url: isSafeImageSrc(src?.signature_url) ? src?.signature_url : null,
          signature_height: Number(src?.signature_height) || 28,
          modules: {
            student_photo: src?.student_photo_enabled === true,
          },
        },
      };

      return { student, exam, marks, madrasah };
    }, [result, fallbackInstitution]);

    const handleDownloadPdf = useCallback(
      async (targetLang?: 'bn' | 'en') => {
        if (!templateProps || downloadingLang) return;
        const langToUse: 'bn' | 'en' = targetLang || sheetLang;
        setDownloadingLang(langToUse);
        setDownloadError(null);
        try {
          await generateResultPDF(
            templateProps.student,
            templateProps.exam,
            templateProps.marks,
            templateProps.madrasah,
            langToUse,
            undefined,
            'classic'
          );
        } catch (err: any) {
          console.error('Public marksheet PDF download failed:', err);
          setDownloadError(
            langToUse === 'bn'
              ? 'মার্কশিট PDF তৈরি করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
              : 'Failed to generate marksheet PDF. Please try again.'
          );
        } finally {
          setDownloadingLang(null);
        }
      },
      [templateProps, downloadingLang, sheetLang]
    );

    const handlePrint = useCallback(() => {
      if (!templateProps) return;
      document.body.classList.add('deenora-printing-marksheet');
      const cleanup = () => {
        document.body.classList.remove('deenora-printing-marksheet');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.setTimeout(() => {
        window.print();
        window.setTimeout(cleanup, 1200);
      }, 60);
    }, [templateProps]);

    useImperativeHandle(
      ref,
      () => ({
        downloadPdf: handleDownloadPdf,
        printMarksheet: handlePrint,
      }),
      [handleDownloadPdf, handlePrint]
    );

    if (!result || !templateProps) return null;

    return (
      <>
        <style>{`
          @media print {
            @page {
              size: A4 portrait;
              margin: 0;
            }
            body.deenora-printing-marksheet * {
              visibility: hidden !important;
            }
            body.deenora-printing-marksheet .deenora-marksheet-print-target,
            body.deenora-printing-marksheet .deenora-marksheet-print-target * {
              visibility: visible !important;
            }
            body.deenora-printing-marksheet .deenora-marksheet-print-target {
              position: fixed !important;
              left: 0 !important;
              top: 0 !important;
              width: 794px !important;
              height: 1123px !important;
              background: #ffffff !important;
              z-index: 999999 !important;
              padding: 0 !important;
              margin: 0 !important;
              box-shadow: none !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
          }
        `}</style>

        {/* Hidden unscaled A4 ResultSheetTemplate for crisp native printing */}
        <div
          aria-hidden="true"
          className="deenora-marksheet-print-target"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: 0,
            width: '794px',
            backgroundColor: '#ffffff',
            zIndex: -1,
            pointerEvents: 'none',
          }}
        >
          <ResultSheetTemplate
            student={templateProps.student}
            exam={templateProps.exam}
            marks={templateProps.marks}
            madrasah={templateProps.madrasah}
            lang={sheetLang}
          />
        </div>

        {/* Interactive Responsive Modal showing only the Marksheet preview */}
        {isOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="একাডেমিক ট্রান্সক্রিপ্ট"
            onClick={onClose}
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
            >
              {/* Clean Top Header Bar with Bangla / English Preview Toggle & Close */}
              <div className="px-3.5 sm:px-5 py-3 bg-slate-900 text-white flex items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center shrink-0">
                    <Award size={17} className="text-blue-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-black truncate">
                      {sheetLang === 'bn' ? 'একাডেমিক ট্রান্সক্রিপ্ট' : 'Academic Transcript'}
                    </div>
                    <div className="text-[11px] text-slate-300 font-medium truncate tabular-nums">
                      {result.student_name} · {sheetLang === 'bn' ? `রোল ${toBnDigit(result.roll)}` : `Roll ${result.roll}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Live Preview Language Switcher */}
                  <div className="inline-flex items-center p-0.5 rounded-xl bg-white/10 border border-white/15">
                    <button
                      type="button"
                      onClick={() => setSheetLang('bn')}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                        sheetLang === 'bn'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-200 hover:text-white'
                      }`}
                    >
                      বাংলা
                    </button>
                    <button
                      type="button"
                      onClick={() => setSheetLang('en')}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                        sheetLang === 'en'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-200 hover:text-white'
                      }`}
                    >
                      English
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="বন্ধ করুন"
                    className="w-9 h-9 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white flex items-center justify-center transition-all cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {downloadError && (
                <div className="px-4 sm:px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-700 text-xs font-bold">
                  {downloadError}
                </div>
              )}

              {/* Scrollable Existing ResultSheetTemplate Preview (auto-scaled cleanly for mobile & desktop) */}
              <div className="flex-1 overflow-y-auto bg-slate-200/80 p-2 sm:p-5">
                <div ref={previewContainerRef} className="w-full max-w-[794px] mx-auto">
                  <div
                    className="mx-auto overflow-hidden rounded-lg shadow-xl bg-white"
                    style={{
                      width: `${Math.round(794 * previewScale)}px`,
                      height: `${Math.round(1123 * previewScale)}px`,
                    }}
                  >
                    <div
                      style={{
                        width: '794px',
                        height: '1123px',
                        transform: `scale(${previewScale})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      <ResultSheetTemplate
                        student={templateProps.student}
                        exam={templateProps.exam}
                        marks={templateProps.marks}
                        madrasah={templateProps.madrasah}
                        lang={sheetLang}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
);

PublicMarksheetModal.displayName = 'PublicMarksheetModal';

export default PublicMarksheetModal;
