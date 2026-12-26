import React, { useState, useEffect, useRef } from 'react';
import { ChevronLeft, FileText, Download, UserCheck, Loader2, Eye, Minus, Plus, RotateCcw, Type } from 'lucide-react';
import { Institution, Profile, Class, Student, Language } from '../types';
import { supabase } from '../supabase';
import { t } from '../translations';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import jsPDF from 'jspdf';
import { saveJsPdf } from '../utils/fileDownloader';
import { toJpeg, toPng } from 'html-to-image';
import { CertificateTemplate, computeAutoInstitutionNameSize, ArabicCertificateOverrides } from '../components/pdf/CertificateTemplate';
import { solaimanLipiBase64 } from '../utils/fonts';
import { extractStudentExtraFields } from '../utils/studentExtraFields';

import { requestManager } from 'services/RequestManager';
import { resolveExamStudents } from '../utils/historicalExamStudents';

interface CertificatesProps {
  lang: Language;
  madrasah: Institution | null;
  onBack: () => void;
  profile: Profile | null;
  activeYear?: any;
}

const certificateTypes = [
  { id: 'tc', label: 'Transfer Certificate (TC)', labelBn: 'ট্রান্সফার সার্টিফিকেট (টিসি)' },
  { id: 'testimonial', label: 'Testimonial', labelBn: 'প্রশংসাপত্র' },
  { id: 'exam_cert', label: 'General Certificate', labelBn: 'সনদপত্র' },
  { id: 'attestation', label: 'Attestation Certificate', labelBn: 'প্রত্যয়ন পত্র' },
  { id: 'character', label: 'Character Certificate', labelBn: 'চারিত্রিক সনদপত্র' },
];

import { sortMadrasahClasses } from 'pages/Classes';

const Certificates: React.FC<CertificatesProps> = ({ lang, madrasah, onBack, profile, activeYear }) => {
  const [classes, setClasses] = useState<Class[]>([]);
  const [academicYears, setAcademicYears] = useState<any[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<string>(activeYear?.id || '');
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedClassMap, setSelectedClassMap] = useState<Record<string, string>>({});
  const prevActiveYearIdRef = useRef<string>(activeYear?.id || '');
  
  const isMadrasahAccount = madrasah?.institution_type === 'madrasah';
  const [certLang, setCertLang] = useState<'bn' | 'en' | 'ar'>('bn');
  const [arabicGender, setArabicGender] = useState<'male' | 'female'>('male');
  const [arStudentName, setArStudentName] = useState<string>('');
  const [arFatherName, setArFatherName] = useState<string>('');
  const [arMotherName, setArMotherName] = useState<string>('');
  const [arClassName, setArClassName] = useState<string>('');
  const [arAddress, setArAddress] = useState<string>('');
  const [arInstName, setArInstName] = useState<string>('');
  const [arInstAddress, setArInstAddress] = useState<string>('');
  
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [selectedType, setSelectedType] = useState<string>('testimonial');
  const [issueDate, setIssueDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [gpa, setGpa] = useState<string>('');
  const [institutionNameFontSize, setInstitutionNameFontSize] = useState<number | null>(null);
  
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // For responsive preview
  const [previewScale, setPreviewScale] = useState(1);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  const safeMadrasahConfig = (() => {
    const cfg = madrasah?.config_json as any;
    if (typeof cfg === 'string') {
      try { return JSON.parse(cfg) || {}; } catch { return {}; }
    }
    return cfg || {};
  })();

  const hasArabicCalligraphy = Boolean(isMadrasahAccount && safeMadrasahConfig?.arabic_calligraphy_url);

  useEffect(() => {
    if (!isMadrasahAccount && certLang === 'ar') {
      setCertLang('bn');
    }
  }, [isMadrasahAccount, certLang]);

  useEffect(() => {
    setArInstAddress(safeMadrasahConfig?.address_arabic || '');
  }, [madrasah?.id, safeMadrasahConfig?.address_arabic]);

  const currentInstDisplayName = certLang === 'ar'
    ? (arInstName.trim() || madrasah?.name || 'اسم المؤسسة')
    : certLang === 'bn'
      ? (madrasah?.name || 'প্রতিষ্ঠানের নাম')
      : (safeMadrasahConfig?.name_english || madrasah?.name || 'Institution Name');
  const autoInstFontSize = computeAutoInstitutionNameSize(currentInstDisplayName, certLang);
  const effectiveInstFontSize = institutionNameFontSize ?? autoInstFontSize;

  useEffect(() => {
    if (!madrasah?.id) return;
    try {
      const saved = localStorage.getItem(`cert_inst_name_size_${madrasah.id}`);
      if (saved && saved !== 'auto') {
        const parsed = Number(saved);
        if (!Number.isNaN(parsed) && parsed >= 18 && parsed <= 56) {
          setInstitutionNameFontSize(parsed);
          return;
        }
      }
      setInstitutionNameFontSize(null);
    } catch {
      setInstitutionNameFontSize(null);
    }
  }, [madrasah?.id]);

  const updateInstitutionNameSize = (nextSize: number | null) => {
    const clamped = nextSize === null ? null : Math.max(18, Math.min(56, Math.round(nextSize)));
    setInstitutionNameFontSize(clamped);
    if (madrasah?.id) {
      try {
        localStorage.setItem(`cert_inst_name_size_${madrasah.id}`, clamped === null ? 'auto' : String(clamped));
      } catch {}
    }
  };

  useEffect(() => {
    const nextActiveId = activeYear?.id || '';
    if (nextActiveId && (!selectedYearId || prevActiveYearIdRef.current !== nextActiveId)) {
      setSelectedYearId(nextActiveId);
      prevActiveYearIdRef.current = nextActiveId;
    }
  }, [activeYear?.id]);

  const selectedYearObj =
    academicYears.find((y: any) => y.id === selectedYearId) || activeYear || null;

  useEffect(() => {
    fetchClasses();
  }, [madrasah]);

  useEffect(() => {
    if (selectedClassId) {
      fetchStudents(selectedClassId);
    } else {
      setStudents([]);
    }
  }, [selectedClassId, selectedYearId, selectedYearObj?.status]);

  useEffect(() => {
    if (!selectedStudentId || !selectedClassId || !madrasah) {
      setGpa('');
      return;
    }

    let cancelled = false;
    const fetchStudentGpa = async () => {
      try {
        setGpa('');
        const targetYearId =
          selectedYearObj?.id || activeYear?.id || (madrasah?.config_json as any)?.active_academic_year_id || null;

        let latestExam: any = null;
        if (targetYearId) {
          const { data: yearExam } = await supabase
            .from('exams')
            .select('*')
            .eq('institution_id', madrasah.id)
            .eq('class_id', selectedClassId)
            .eq('academic_year_id', targetYearId)
            .order('exam_date', { ascending: false, nullsFirst: false })
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          latestExam = yearExam;
        }

        if (!latestExam) {
          const { data: fallbackExam } = await supabase
            .from('exams')
            .select('*')
            .eq('institution_id', madrasah.id)
            .eq('class_id', selectedClassId)
            .order('exam_date', { ascending: false, nullsFirst: false })
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          latestExam = fallbackExam;
        }

        if (!latestExam || cancelled) return;

        const [{ data: subjects }, { data: marks }] = await Promise.all([
          supabase.from('exam_subjects').select('*').eq('exam_id', latestExam.id),
          supabase.from('exam_marks').select('*').eq('exam_id', latestExam.id).eq('student_id', selectedStudentId)
        ]);

        if (!subjects || subjects.length === 0 || !marks || marks.length === 0 || cancelled) return;

        let passStatus = true;
        let pointsSum = 0;
        let numMainSubjects = 0;
        const cfg = (madrasah.config_json as any) || {};
        const rs = cfg.class_result_engines?.[selectedClassId] || cfg.result_system || 'grading';
        const hasOptionalSupport = rs === 'grading_optional' || rs === 'high_school';

        subjects.forEach(sub => {
          const markRow = marks.find(m => m.subject_id === sub.id);
          const rawMark = markRow?.marks_obtained;
          const hasMark = rawMark !== undefined && rawMark !== null && rawMark !== '';
          const score = hasMark ? (typeof rawMark === 'string' ? parseFloat(rawMark) : Number(rawMark)) : 0;
          const fullMarks = Number(sub.full_marks) > 0 ? Number(sub.full_marks) : 100;
          const rawPass = sub.pass_marks;
          const passMarks = (rawPass !== null && rawPass !== undefined && String(rawPass).trim() !== '' && !isNaN(Number(rawPass)))
            ? Number(rawPass)
            : Math.ceil(fullMarks * 0.33);
          const failed = !hasMark || score < passMarks;
          const isOptionalEffectively = !!sub.is_optional && hasOptionalSupport;

          if (!isOptionalEffectively && failed) passStatus = false;

          const pct = (score / fullMarks) * 100;

          let gp = 0;
          if (!failed) {
            if (pct >= 80) gp = 5.00;
            else if (pct >= 70) gp = 4.00;
            else if (pct >= 60) gp = 3.50;
            else if (pct >= 50) gp = 3.00;
            else if (pct >= 40) gp = 2.00;
            else gp = 1.00;
          }

          if (hasOptionalSupport) {
            if (!isOptionalEffectively) {
              pointsSum += gp;
              numMainSubjects++;
            } else if (gp > 2) {
              pointsSum += (gp - 2);
            }
          } else {
            pointsSum += gp;
            numMainSubjects++;
          }
        });

        if (cancelled) return;

        if (!passStatus) {
          setGpa('0.00');
          return;
        }

        const finalGpa = numMainSubjects > 0 ? Math.min(5.00, pointsSum / numMainSubjects) : 0;
        setGpa(finalGpa.toFixed(2));
      } catch (err) {
        console.error('Error computing GPA:', err);
      }
    };

    fetchStudentGpa();
    return () => {
      cancelled = true;
    };
  }, [selectedStudentId, selectedClassId, selectedYearId, madrasah]);

  useEffect(() => {
    const st = students.find(s => s.id === selectedStudentId);
    if (!st) {
      setArStudentName('');
      setArFatherName('');
      setArMotherName('');
      setArClassName('');
      setArAddress('');
      return;
    }
    const extra = extractStudentExtraFields(st);
    const resolvedFather = (extra.father_name || (st as any).father_name || '').trim();
    const resolvedClass = selectedClassMap[selectedClassId] || classes.find(c => c.id === selectedClassId)?.class_name || '';
    const rawGender = String((st as any).gender || '').toLowerCase().trim();
    const detectedFemale = rawGender === 'female' || rawGender === 'f' || rawGender.includes('ছাত্রী') || rawGender.includes('মেয়ে') || rawGender.includes('girl');
    setArabicGender(detectedFemale ? 'female' : 'male');
    setArStudentName(st.student_name || '');
    setArFatherName(resolvedFather);
    setArMotherName(st.mother_name || '');
    setArClassName(resolvedClass);
    setArAddress(st.address || '');
  }, [selectedStudentId, selectedClassId, students, classes, selectedClassMap]);

  useEffect(() => {
    const updateScale = () => {
      if (previewContainerRef.current) {
        // Find the actual container width instead of assuming offsetWidth
        const parentWidth = previewContainerRef.current.parentElement?.clientWidth || window.innerWidth;
        const availableWidth = parentWidth - 48; // padding
        const scale = Math.min(1, availableWidth / 1122);
        setPreviewScale(scale);
      }
    };
    
    updateScale();
    window.addEventListener('resize', updateScale);
    
    let observer: ResizeObserver;
    if (previewContainerRef.current) {
      observer = new ResizeObserver(updateScale);
      observer.observe(previewContainerRef.current.parentElement!);
    }
    
    return () => {
      window.removeEventListener('resize', updateScale);
      if (observer) observer.disconnect();
    }
  }, [selectedStudentId, students, classes]);

  const fetchClasses = async () => {
    if (!madrasah) return;
    setLoadingConfig(true);
    try {
      const [classesRes, yearsRes] = await Promise.all([
        requestManager.cachedFetch(
          'classes',
          (q) => q.select('*').eq('institution_id', madrasah.id).order('sort_order', { ascending: true }),
          `classes:${madrasah.id}`,
          30 * 60 * 1000 // 30 mins
        ),
        requestManager.cachedFetch(
          'academic_years',
          (q) => q.select('*').eq('institution_id', madrasah.id).order('year_name', { ascending: false }),
          `academic_years:${madrasah.id}`,
          30 * 60 * 1000 // 30 mins
        )
      ]);

      if (classesRes.error) throw classesRes.error;
      const sortedClasses = sortMadrasahClasses(classesRes.data || []);
      setClasses(sortedClasses);
      const map: Record<string, string> = {};
      sortedClasses.forEach((c: Class) => map[c.id] = c.class_name);
      setSelectedClassMap(map);

      if (!yearsRes.error && Array.isArray(yearsRes.data)) {
        setAcademicYears(yearsRes.data);
        if (!selectedYearId && yearsRes.data.length > 0) {
          const defaultYr =
            (activeYear?.id && yearsRes.data.find((y: any) => y.id === activeYear.id)) ||
            yearsRes.data.find((y: any) => y.status === 'active') ||
            yearsRes.data[0];
          if (defaultYr?.id) {
            setSelectedYearId(defaultYr.id);
          }
        }
      }
    } catch (err: any) {
      console.error('Error fetching classes:', err);
    } finally {
      setLoadingConfig(false);
    }
  };

  const fetchStudents = async (classId: string) => {
    if (!madrasah) return;
    setLoadingStudents(true);
    try {
      const yearObj = academicYears.find((y: any) => y.id === selectedYearId) || activeYear || null;
      const targetYearId = yearObj?.id || selectedYearId || (madrasah?.config_json as any)?.active_academic_year_id;
      const isAdvanceOrHistorical = Boolean(yearObj && yearObj.status !== 'active');

      let resolvedList: any[] = [];
      if (isAdvanceOrHistorical) {
        const className = selectedClassMap[classId] || classes.find(c => c.id === classId)?.class_name || '';
        resolvedList = await resolveExamStudents({
          supabase,
          institutionId: madrasah.id,
          classId,
          className,
          academicYearId: targetYearId || null,
          isActiveYear: false,
        });
      } else {
        let query = supabase
          .from('students')
          .select('*')
          .eq('institution_id', madrasah.id)
          .eq('class_id', classId);

        if (targetYearId) {
          query = query.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
        }

        const { data, error } = await query.order('roll', { ascending: true });
        if (error) throw error;
        resolvedList = data || [];
      }

      setStudents(resolvedList);
      if (resolvedList.length > 0) {
        setSelectedStudentId(resolvedList[0].id);
      } else {
        setSelectedStudentId('');
      }
    } catch (err: any) {
      console.error('Error fetching students:', err);
    } finally {
      setLoadingStudents(false);
    }
  };

  const formatIssueDate = () => {
    if (!issueDate) return '';
    const d = new Date(issueDate);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  };

  const getStudentWithClass = () => {
    const student = students.find(s => s.id === selectedStudentId);
    if (!student) return null;
    return {
       ...student,
       className: selectedClassMap[selectedClassId] || classes.find(c => c.id === selectedClassId)?.class_name || '',
       gpa: gpa
    };
  };

  const arabicOverrides: ArabicCertificateOverrides = {
    studentName: arStudentName,
    fatherName: arFatherName,
    motherName: arMotherName,
    className: arClassName,
    address: arAddress,
    institutionName: arInstName,
    institutionAddress: arInstAddress
  };

  const generatePDF = async () => {
    if (!madrasah || !selectedStudentId) return;
    const studentWithClass = getStudentWithClass();
    if (!studentWithClass) return;

    setDownloading(true);
    const typeName = certificateTypes.find(t => t.id === selectedType)?.label.replace(/\s+/g, '_') || 'Certificate';
    const safeStudentName = (studentWithClass.student_name || 'Student').replace(/\s+/g, '_');
    const filename = `${safeStudentName}_${typeName}.pdf`;

    try {
      // 1. Server-Side Generation with /api/pdf (Puppeteer + Supabase cache)
      const certHtml = renderToString(
        <CertificateTemplate 
          madrasah={madrasah} 
          student={studentWithClass} 
          type={selectedType}
          issueDate={formatIssueDate()}
          certLang={certLang}
          institutionNameFontSize={institutionNameFontSize}
          arabicGender={arabicGender}
          arabicOverrides={certLang === 'ar' ? arabicOverrides : undefined}
        />
      );

      const fullHtml = `
        <!DOCTYPE html>
        <html lang="${certLang}" dir="${certLang === 'ar' ? 'rtl' : 'ltr'}">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${safeStudentName}_Certificate</title>
          <link rel="preconnect" href="https://fonts.googleapis.com">
          <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Amiri:ital,wght@0,400;0,700;1,400&family=Aref+Ruqaa:wght@400;700&family=Charm:wght@400;700&family=Noto+Naskh+Arabic:wght@400;600;700&family=Noto+Serif+Bengali:wght@400;700;900&family=Noto+Sans+Bengali:wght@400;500;600;700;800&family=Scheherazade+New:wght@400;700&family=Tiro+Bangla:ital@0;1&family=Playfair+Display:ital,wght@0,400..900;1,400..900&family=Inter:wght@400;500;600;700&display=swap">
          <script src="https://cdn.tailwindcss.com"></script>
          <style>
            @font-face {
              font-family: 'SolaimanLipi';
              src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype'),
                   url('https://cdn.jsdelivr.net/gh/maateen/bangla-web-fonts@main/fonts/solaiman-lipi/solaimanlipi-normal-v1.0.ttf') format('truetype');
              font-weight: normal;
              font-style: normal;
              font-display: swap;
            }
            @font-face {
              font-family: 'SolaimanLipi';
              src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype'),
                   url('https://cdn.jsdelivr.net/gh/maateen/bangla-web-fonts@main/fonts/solaiman-lipi/solaimanlipi-bold-v1.0.ttf') format('truetype');
              font-weight: bold;
              font-style: normal;
              font-display: swap;
            }
            @page {
              size: a4 landscape;
              margin: 0;
            }
            html, body {
              margin: 0;
              padding: 0;
              background-color: white;
              width: 297mm;
              height: 210mm;
              overflow: hidden;
              display: flex;
              justify-content: center;
              align-items: center;
              ${certLang === 'ar' ? "font-family: 'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', serif;" : ''}
            }
            .cert-scale-wrapper {
              width: 1122px;
              height: 793px;
              box-sizing: border-box;
              overflow: hidden;
              ${certLang === 'ar' ? "font-family: 'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', serif;" : ''}
            }
          </style>
        </head>
        <body>
          <div class="cert-scale-wrapper">
            ${certHtml}
          </div>
        </body>
        </html>
      `;

      const response = await fetch('/api/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: fullHtml,
          format: 'a4',
          orientation: 'landscape',
          entity_type: 'certificate',
          entity_id: `${studentWithClass.id}_${selectedType}_${certLang}`,
          filename: filename,
          force_refresh: true
        })
      });

      if (response.ok) {
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = await response.json();
          if (data.url) {
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = data.url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            return;
          }
        } else {
          const blob = await response.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.style.display = 'none';
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          window.URL.revokeObjectURL(url);
          document.body.removeChild(a);
          return;
        }
      }
      throw new Error('Server PDF generation returned non-OK response');
    } catch (serverErr) {
      console.warn('Server PDF generation failed, falling back to client-side:', serverErr);

      // 2. Client-side Fallback using html-to-image + jsPDF
      try {
        const container = document.createElement('div');
        container.style.position = 'absolute';
        container.style.top = '-9999px';
        container.style.left = '-9999px';
        document.body.appendChild(container);

        const root = createRoot(container);
        
        await new Promise<void>((resolve) => {
          root.render(
            <CertificateTemplate 
              madrasah={madrasah} 
              student={studentWithClass} 
              type={selectedType}
              issueDate={formatIssueDate()}
              certLang={certLang}
              institutionNameFontSize={institutionNameFontSize}
              arabicGender={arabicGender}
              arabicOverrides={certLang === 'ar' ? arabicOverrides : undefined}
            />
          );
          setTimeout(resolve, 800);
        });

        // Wait for all fonts (especially Arabic webfonts) to be loaded before rendering canvas
        if (typeof document !== 'undefined' && (document as any).fonts) {
          try {
            if (certLang === 'ar' && typeof (document as any).fonts.load === 'function') {
              await Promise.allSettled([
                (document as any).fonts.load('16px "Amiri"'),
                (document as any).fonts.load('700 16px "Amiri"'),
                (document as any).fonts.load('16px "Noto Naskh Arabic"'),
                (document as any).fonts.load('700 24px "Aref Ruqaa"'),
              ]);
            }
            if ((document as any).fonts.ready) {
              await (document as any).fonts.ready;
            }
          } catch (e) {
            // ignore
          }
        }

        const dataUrl = await toPng(container.firstElementChild as HTMLElement, { 
          pixelRatio: 2, 
          width: 1122, 
          height: 793, 
          backgroundColor: '#ffffff' 
        });

        const pdf = new jsPDF({
          orientation: 'landscape',
          unit: 'mm',
          format: 'a4'
        });

        pdf.addImage(dataUrl, 'PNG', 0, 0, 297, 210, undefined, 'FAST');
        await saveJsPdf(pdf, filename);

        root.unmount();
        document.body.removeChild(container);
      } catch (clientErr) {
        console.error("Error generating Certificate PDF fallback:", clientErr);
        alert(lang === 'bn' ? 'পিডিএফ তৈরি করতে সমস্যা হয়েছে' : 'Failed to generate PDF');
      }
    } finally {
      setDownloading(false);
    }
  };

  const activeStudent = getStudentWithClass();

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-32">
      {/* Header */}
      <div className="flex items-center gap-4 bg-white p-4 rounded-3xl shadow-sm border border-slate-100">
        <button onClick={onBack} className="p-3 bg-slate-50 text-slate-500 rounded-2xl hover:bg-slate-100 active:scale-95 transition-all">
          <ChevronLeft size={24} />
        </button>
        <div className="flex-1">
          <h2 className="text-xl font-black text-[#1E3A8A]">
            {lang === 'bn' ? 'সার্টিফিকেট জেনারেটর' : 'Certificate Generator'}
          </h2>
          <p className="text-xs font-bold text-slate-400 mt-1 uppercase tracking-widest gap-2 flex items-center">
             <FileText size={12} /> {lang === 'bn' ? 'সনদপত্র ও প্রশংসাপত্র' : 'Testimonials & Certificates'}
          </p>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 p-6 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Certificate Type */}
          <div>
            <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
              {lang === 'bn' ? 'সার্টিফিকেটের ধরন' : 'Certificate Type'}
            </label>
            <div className="grid gap-3">
              {certificateTypes.map(type => (
                <button
                  key={type.id}
                  onClick={() => setSelectedType(type.id)}
                  className={`flex items-center gap-4 p-4 rounded-2xl text-left transition-all border-2 ${selectedType === type.id ? 'border-amber-500 bg-amber-50' : 'border-slate-100 bg-white hover:border-amber-200'}`}
                >
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${selectedType === type.id ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-400'}`}>
                     <AwardIcon selected={selectedType === type.id} />
                  </div>
                  <div>
                    <h3 className={`text-sm font-bold ${selectedType === type.id ? 'text-amber-900' : 'text-slate-700'}`}>
                      {lang === 'bn' ? type.labelBn : type.label}
                    </h3>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-6">
            {/* Language Selection */}
            <div>
              <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
                {lang === 'bn' ? 'সার্টিফিকেটের ভাষা' : 'Certificate Language'}
              </label>
              <div className={`grid ${isMadrasahAccount ? 'grid-cols-3' : 'grid-cols-2'} gap-3`}>
                <button
                  type="button"
                  onClick={() => setCertLang('bn')}
                  className={`py-3 rounded-2xl font-bold flex flex-col items-center justify-center transition-all border-2 ${certLang === 'bn' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-100 bg-white text-slate-500 hover:border-amber-200'}`}
                >
                  <span className="text-sm">বাংলা</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCertLang('en')}
                  className={`py-3 rounded-2xl font-bold flex flex-col items-center justify-center transition-all border-2 ${certLang === 'en' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-100 bg-white text-slate-500 hover:border-amber-200'}`}
                >
                  <span className="text-sm">English</span>
                </button>
                {isMadrasahAccount && (
                  <button
                    type="button"
                    onClick={() => setCertLang('ar')}
                    className={`py-3 rounded-2xl font-bold flex flex-col items-center justify-center transition-all border-2 ${certLang === 'ar' ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-100 bg-white text-slate-500 hover:border-emerald-200'}`}
                  >
                    <span className="text-base leading-none" style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}>العربية</span>
                  </button>
                )}
              </div>
            </div>

            {/* Academic Year Selection */}
            {academicYears.length > 0 && (
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
                  {lang === 'bn' ? 'শিক্ষাবর্ষ (Academic Year)' : 'Academic Year'}
                </label>
                <select
                  value={selectedYearId}
                  onChange={(e) => setSelectedYearId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-sm font-bold rounded-2xl px-4 py-4 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 appearance-none"
                >
                  {academicYears.map((yr: any) => (
                    <option key={yr.id} value={yr.id}>
                      {yr.year_name} {yr.status === 'active'
                        ? (lang === 'bn' ? '— (বর্তমান সক্রিয়)' : '— (Active)')
                        : (lang === 'bn' ? '— (আর্কাইভ / অন্যান্য)' : '— (Archived / Other)')}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Class Selection */}
            <div>
              <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
                {lang === 'bn' ? 'শ্রেণী নির্বাচন করুন' : 'Select Class'}
              </label>
              {loadingConfig ? (
                <div className="h-14 bg-slate-50 animate-pulse rounded-2xl" />
              ) : (
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-sm font-bold rounded-2xl px-4 py-4 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 appearance-none"
                >
                  <option value="">{t('select_class', lang)}</option>
                  {classes.map(c => (
                    <option key={c.id} value={c.id}>{c.class_name}</option>
                  ))}
                </select>
              )}
            </div>

            {/* Student Selection */}
            {selectedClassId && (
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
                  {lang === 'bn' ? 'শিক্ষার্থী নির্বাচন করুন' : 'Select Student'}
                </label>
                {loadingStudents ? (
                  <div className="h-14 bg-slate-50 animate-pulse rounded-2xl" />
                ) : students.length > 0 ? (
                  <select
                    value={selectedStudentId}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-sm font-bold rounded-2xl px-4 py-4 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 appearance-none"
                  >
                    {students.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.roll ? `${s.roll} - ` : ''}{s.student_name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="p-4 bg-amber-50 text-amber-700 rounded-2xl text-sm font-bold border border-amber-200">
                    {lang === 'bn' ? 'এই শ্রেণীতে কোন শিক্ষার্থী নেই' : 'No students in this class'}
                  </div>
                )}
              </div>
            )}

            {/* GPA / Arabic Division for Testimonial & Exam Certificate */}
            {(selectedType === 'testimonial' || selectedType === 'exam_cert') && (
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2 pl-1">
                  {certLang === 'ar'
                    ? (lang === 'bn' ? 'বিভাগ বা জিপিএ (تقدير / معدل)' : 'Division / GPA (Arabic)')
                    : (lang === 'bn' ? 'জিপিএ (৫.০০ এর মধ্যে)' : 'GPA (Out of 5.00)')}
                </label>
                <input
                  type="text"
                  dir={certLang === 'ar' ? 'rtl' : 'ltr'}
                  style={certLang === 'ar' ? { fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" } : undefined}
                  value={gpa}
                  onChange={(e) => setGpa(e.target.value)}
                  placeholder={certLang === 'ar' ? 'ممتاز / جيد جداً / ٥.٠٠' : (lang === 'bn' ? 'যেমন: ৫.০০ বা 4.85' : 'e.g. 5.00 or 4.85')}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-sm font-bold rounded-2xl px-4 py-3.5 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
                {certLang === 'ar' && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {['ممتاز', 'جيد جداً', 'جيد', 'مقبول'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGpa(preset)}
                        style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                        className={`px-3 py-1 rounded-xl text-sm font-bold border transition-all ${gpa === preset ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'}`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-[11px] font-semibold text-slate-400 mt-1.5 pl-1">
                  {certLang === 'ar'
                    ? (lang === 'bn' ? 'উপরের বিভাগ থেকে বেছে নিতে পারেন অথবা সরাসরি আরবি/জিপিএ লিখতে পারেন।' : 'Pick a classical Arabic division above or type a custom grade/GPA.')
                    : (lang === 'bn'
                        ? 'সর্বশেষ পরীক্ষার ফলাফল থেকে স্বয়ংক্রিয়ভাবে আসে; প্রয়োজনে সরাসরি লিখতে বা পরিবর্তন করতে পারবেন।'
                        : 'Auto-filled from latest exam result if available; you can edit or enter manually.')}
                </p>
              </div>
            )}

            {/* Arabic Certificate Customizations (Madrasah Only) */}
            {isMadrasahAccount && certLang === 'ar' && (
              <div className="bg-emerald-50/50 border border-emerald-200/80 rounded-2xl p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-emerald-900 uppercase tracking-wider">
                    {lang === 'bn' ? 'আরবি সার্টিফিকেটের তথ্য (العربية)' : 'Arabic Certificate Details'}
                  </span>
                  <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-emerald-200">
                    <button
                      type="button"
                      onClick={() => setArabicGender('male')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${arabicGender === 'male' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-emerald-50'}`}
                    >
                      {lang === 'bn' ? 'ছাত্র (طالب)' : 'Male (طالب)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setArabicGender('female')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${arabicGender === 'female' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-emerald-50'}`}
                    >
                      {lang === 'bn' ? 'ছাত্রী (طالبة)' : 'Female (طالبة)'}
                    </button>
                  </div>
                </div>

                {hasArabicCalligraphy ? (
                  <div className="bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5 text-[11px] font-bold text-emerald-800 leading-relaxed">
                    {lang === 'bn'
                      ? 'প্রোফাইল সেটিংসের আরবি ক্যালিগ্রাফি প্রতিষ্ঠানের নাম হিসেবে স্বয়ংক্রিয়ভাবে যুক্ত হয়েছে। নিচের সাইজ স্লাইডার দিয়ে ক্যালিগ্রাফি ছোট-বড় করতে পারবেন।'
                      : 'Arabic calligraphy from Profile Settings is automatically applied as the institution name. Use the size slider below to scale it.'}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="block text-[10px] font-black text-emerald-800 uppercase tracking-wider pl-1">
                      {lang === 'bn' ? 'প্রতিষ্ঠানের আরবি নাম (প্রোফাইলে ক্যালিগ্রাফি না থাকায়)' : 'Institution Name (Arabic)'}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                      value={arInstName}
                      onChange={(e) => setArInstName(e.target.value)}
                      placeholder="الجامعة الإسلامية..."
                      className="w-full bg-white border border-emerald-200 text-slate-800 text-base font-bold rounded-xl px-3.5 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-[10px] font-black text-emerald-800 uppercase tracking-wider pl-1">
                    {lang === 'bn' ? 'প্রতিষ্ঠানের আরবি ঠিকানা' : 'Institution Address (Arabic)'}
                  </label>
                  <input
                    type="text"
                    dir="rtl"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                    value={arInstAddress}
                    onChange={(e) => setArInstAddress(e.target.value)}
                    placeholder="داكا، بنغلاديش"
                    className="w-full bg-white border border-emerald-200 text-slate-800 text-base font-bold rounded-xl px-3.5 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1">
                      {lang === 'bn' ? 'শিক্ষার্থীর আরবি নাম' : 'Student Name (Arabic)'}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                      value={arStudentName}
                      onChange={(e) => setArStudentName(e.target.value)}
                      placeholder="محمد عبد الله"
                      className="w-full bg-white border border-slate-200 text-slate-800 text-base font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1">
                      {lang === 'bn' ? 'শ্রেণির আরবি নাম' : 'Class Name (Arabic)'}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                      value={arClassName}
                      onChange={(e) => setArClassName(e.target.value)}
                      placeholder="الصف الخامس / ميزان"
                      className="w-full bg-white border border-slate-200 text-slate-800 text-base font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1">
                      {lang === 'bn' ? 'পিতার আরবি নাম' : 'Father Name (Arabic)'}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                      value={arFatherName}
                      onChange={(e) => setArFatherName(e.target.value)}
                      placeholder="عبد الرحمن"
                      className="w-full bg-white border border-slate-200 text-slate-800 text-base font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1">
                      {lang === 'bn' ? 'মাতার আরবি নাম' : 'Mother Name (Arabic)'}
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                      value={arMotherName}
                      onChange={(e) => setArMotherName(e.target.value)}
                      placeholder="آمنة خاتون"
                      className="w-full bg-white border border-slate-200 text-slate-800 text-base font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-wider pl-1">
                    {lang === 'bn' ? 'শিক্ষার্থীর আরবি ঠিকানা' : 'Student Address (Arabic)'}
                  </label>
                  <input
                    type="text"
                    dir="rtl"
                    style={{ fontFamily: "'Amiri', 'Noto Naskh Arabic', serif" }}
                    value={arAddress}
                    onChange={(e) => setArAddress(e.target.value)}
                    placeholder="قرية...، مديرية...، محافظة..."
                    className="w-full bg-white border border-slate-200 text-slate-800 text-base font-bold rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}

            {/* Issue Date */}
            <div>
              <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-3 pl-1">
                {lang === 'bn' ? 'ইস্যুর তারিখ' : 'Issue Date'}
              </label>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-sm font-bold rounded-2xl px-4 py-4 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
              />
            </div>
            
            {/* Institution Name Font Size Control */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-black text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Type size={14} className="text-amber-600" />
                  {certLang === 'ar' && hasArabicCalligraphy && !arInstName.trim()
                    ? (lang === 'bn' ? 'ক্যালিগ্রাফি নামের সাইজ' : 'Calligraphy Size')
                    : (lang === 'bn' ? 'প্রতিষ্ঠানের নামের সাইজ' : 'Institution Name Size')}
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black text-slate-700 bg-white border border-slate-200 px-2.5 py-1 rounded-lg">
                    {institutionNameFontSize === null
                      ? (lang === 'bn' ? `অটো (${autoInstFontSize}px)` : `Auto (${autoInstFontSize}px)`)
                      : `${effectiveInstFontSize}px`}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateInstitutionNameSize(null)}
                    disabled={institutionNameFontSize === null}
                    title={lang === 'bn' ? 'অটো সাইজে ফিরুন' : 'Reset to Auto Fit'}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                      institutionNameFontSize === null
                        ? 'bg-amber-500 text-white shadow-sm'
                        : 'bg-white border border-slate-200 text-slate-600 hover:border-amber-400 hover:text-amber-700'
                    }`}
                  >
                    <RotateCcw size={12} />
                    <span>{lang === 'bn' ? 'অটো' : 'Auto'}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => updateInstitutionNameSize(effectiveInstFontSize - 2)}
                  disabled={effectiveInstFontSize <= 18}
                  aria-label={lang === 'bn' ? 'ছোট করুন' : 'Decrease size'}
                  className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:border-amber-400 hover:text-amber-700 active:scale-95 disabled:opacity-40 transition-all shrink-0"
                >
                  <Minus size={16} />
                </button>
                <input
                  type="range"
                  min={18}
                  max={56}
                  step={1}
                  value={effectiveInstFontSize}
                  onChange={(e) => updateInstitutionNameSize(Number(e.target.value))}
                  className="flex-1 accent-amber-500 cursor-pointer h-2 bg-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => updateInstitutionNameSize(effectiveInstFontSize + 2)}
                  disabled={effectiveInstFontSize >= 56}
                  aria-label={lang === 'bn' ? 'বড় করুন' : 'Increase size'}
                  className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:border-amber-400 hover:text-amber-700 active:scale-95 disabled:opacity-40 transition-all shrink-0"
                >
                  <Plus size={16} />
                </button>
              </div>

              <p className="text-[11px] font-semibold text-slate-400 leading-relaxed">
                {lang === 'bn'
                  ? 'বড় নাম হলে অটোমেটিক ছোট হয়ে বর্ডারের ভেতরে ফিট হবে; চাইলে স্লাইডার বা (-/+) দিয়ে নিজের মতো ছোট-বড় করতে পারবেন।'
                  : 'Long names auto-shrink to fit inside borders; use the slider or (-/+) to adjust manually anytime.'}
              </p>
            </div>
            
            {/* Download Button */}
            <div className="pt-2">
              <button
                onClick={generatePDF}
                disabled={!selectedStudentId || downloading}
                className={`w-full py-4 rounded-2xl font-bold flex items-center justify-center gap-3 transition-all ${!selectedStudentId || downloading ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-amber-500 text-white hover:bg-amber-600 shadow-xl shadow-amber-500/20 active:scale-95'}`}
              >
                {downloading ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    <span>{lang === 'bn' ? 'পিডিএফ তৈরি হচ্ছে...' : 'Generating PDF...'}</span>
                  </>
                ) : (
                  <>
                    <Download size={20} />
                    <span>{lang === 'bn' ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Live Preview Section */}
      {activeStudent && (
        <div className="bg-slate-100 rounded-3xl p-4 sm:p-6 border border-slate-200 flex flex-col items-center shadow-inner overflow-hidden">
           <div className="w-full flex flex-wrap items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2">
                <Eye className="text-slate-400" size={20} />
                <h3 className="text-sm font-black text-slate-500 uppercase tracking-widest">
                  {lang === 'bn' ? 'সার্টিফিকেট প্রিভিউ' : 'Certificate Preview'}
                </h3>
              </div>

              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200 shadow-xs">
                <span className="text-[11px] font-bold text-slate-500 pr-1">
                  {lang === 'bn' ? 'নামের সাইজ:' : 'Title:'}
                </span>
                <button
                  type="button"
                  onClick={() => updateInstitutionNameSize(effectiveInstFontSize - 2)}
                  disabled={effectiveInstFontSize <= 18}
                  className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-700 hover:border-amber-400 active:scale-95 disabled:opacity-40"
                >
                  <Minus size={14} />
                </button>
                <span className="text-xs font-black text-slate-700 min-w-[42px] text-center">
                  {effectiveInstFontSize}px
                </span>
                <button
                  type="button"
                  onClick={() => updateInstitutionNameSize(effectiveInstFontSize + 2)}
                  disabled={effectiveInstFontSize >= 56}
                  className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-700 hover:border-amber-400 active:scale-95 disabled:opacity-40"
                >
                  <Plus size={14} />
                </button>
                {institutionNameFontSize !== null && (
                  <button
                    type="button"
                    onClick={() => updateInstitutionNameSize(null)}
                    className="ml-1 px-2 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-bold hover:bg-amber-100"
                  >
                    {lang === 'bn' ? 'অটো' : 'Auto'}
                  </button>
                )}
              </div>
           </div>
           
           <div 
             ref={previewContainerRef} 
             className="w-full flex justify-center bg-white shadow-xl border border-slate-200 rounded-xl overflow-hidden relative"
             style={{ height: 793 * previewScale }}
           >
              <div 
                className="absolute origin-top-left flex items-start justify-start"
                style={{ 
                  transform: `scale(${previewScale})`, 
                  width: 1122, 
                  height: 793,
                  left: '50%',
                  marginLeft: -(1122 * previewScale) / 2
                }}
              >
                 <CertificateTemplate 
                    madrasah={madrasah} 
                    student={activeStudent} 
                    type={selectedType}
                    issueDate={formatIssueDate()}
                    certLang={certLang}
                    institutionNameFontSize={institutionNameFontSize}
                    arabicGender={arabicGender}
                    arabicOverrides={certLang === 'ar' ? arabicOverrides : undefined}
                 />
              </div>
           </div>
        </div>
      )}

    </div>
  );
};

const AwardIcon = ({ selected }: { selected: boolean }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={selected ? "2.5" : "2"} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="8" r="6" />
    <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
  </svg>
)

export default Certificates;
