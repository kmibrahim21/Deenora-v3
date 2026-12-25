import React from 'react';
import { Institution, Student } from '../../types';
import { solaimanLipiBase64 } from '../../utils/fonts';
import { extractStudentExtraFields } from '../../utils/studentExtraFields';

interface ExtendedStudent extends Student {
  className?: string;
  name_en?: string;
  gpa?: string;
}

export interface ArabicCertificateOverrides {
  studentName?: string;
  fatherName?: string;
  motherName?: string;
  className?: string;
  address?: string;
  institutionName?: string;
  institutionAddress?: string;
}

interface CertificateTemplateProps {
  madrasah: Institution | null;
  student: ExtendedStudent;
  type: string;
  issueDate?: string;
  certLang?: 'bn' | 'en' | 'ar';
  institutionNameFontSize?: number | null;
  arabicGender?: 'male' | 'female';
  arabicOverrides?: ArabicCertificateOverrides;
}

export const computeAutoInstitutionNameSize = (name: string, langOrIsBn: boolean | 'bn' | 'en' | 'ar'): number => {
  const clean = (name || '').trim();
  if (!clean) return 44;

  const isBn = langOrIsBn === true || langOrIsBn === 'bn';
  const isAr = langOrIsBn === 'ar';

  let units = 0;
  for (const ch of clean) {
    if (ch === ' ') {
      units += 0.32;
    } else if (/[\u064B-\u065F\u0670\u06D6-\u06ED]/.test(ch)) {
      // Arabic diacritics / harakat have zero advance width
      units += 0.0;
    } else if (/[\u0600-\u06FF]/.test(ch)) {
      // Arabic base letters
      units += 0.52;
    } else if (/[\u09BC\u09CD\u200C\u200D]/.test(ch)) {
      // nukta, virama/hasanta, ZWNJ/ZWJ
      units += 0.0;
    } else if (/[\u09BE-\u09CC\u09D7\u0981-\u0983]/.test(ch)) {
      // Bengali vowel signs / kar / anusvara / visarga / chandrabindu
      units += 0.22;
    } else if (/[\u0985-\u09B9\u09DC-\u09DF]/.test(ch)) {
      // Bengali vowels & consonants
      units += 0.62;
    } else if (/[MW@&#%]/.test(ch)) {
      units += 0.85;
    } else if (/[A-Z]/.test(ch)) {
      units += 0.68;
    } else if (/[ilI1.,;:'"|!]/.test(ch)) {
      units += 0.30;
    } else {
      units += 0.56;
    }
  }

  // Safe inner width between left & right gold borders with generous breathing room
  const maxSafeWidthPx = isAr ? 840 : isBn ? 820 : 850;
  const fittedSize = Math.floor(maxSafeWidthPx / Math.max(1, units));
  return Math.max(20, Math.min(44, fittedSize));
};

export const CertificateTemplate: React.FC<CertificateTemplateProps> = ({
  madrasah,
  student,
  type,
  issueDate,
  certLang = 'bn',
  institutionNameFontSize = null,
  arabicGender = 'male',
  arabicOverrides
}) => {
  const isBn = certLang === 'bn';
  const isAr = certLang === 'ar';
  const isFemale = arabicGender === 'female';

  let title = isAr ? 'شهادة نجاح' : isBn ? 'সনদপত্র' : 'Certificate';
  if (type === 'tc') title = isAr ? 'شهادة انتقال' : isBn ? 'ছাড়পত্র (TC)' : 'Transfer Certificate';
  if (type === 'testimonial') title = isAr ? 'شهادة تقدير' : isBn ? 'প্রশংসাপত্র' : 'Testimonial';
  if (type === 'exam_cert') title = isAr ? 'شهادة نجاح' : isBn ? 'সনদপত্র' : 'Certificate';
  if (type === 'attestation') title = isAr ? 'شهادة إثبات قيد' : isBn ? 'প্রত্যয়ন পত্র' : 'Attestation Certificate';
  if (type === 'character') title = isAr ? 'شهادة حسن السيرة والسلوك' : isBn ? 'চারিত্রিক সনদপত্র' : 'Character Certificate';

  const dateStr = issueDate ? issueDate : new Date().toLocaleDateString('en-GB');

  const enToBnNumber = (numStr: string) => {
    const bnNumbers = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    return numStr.replace(/\d/g, (d) => bnNumbers[parseInt(d)]);
  };

  const bnToEnNumber = (numStr: string) => {
    const bnDigits = '০১২৩৪৫৬৭৮৯';
    return numStr.replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
  };

  const toArNumber = (numStr: string) => {
    const arDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
    return bnToEnNumber(String(numStr || '')).replace(/\d/g, (d) => arDigits[parseInt(d, 10)]);
  };

  const currentYearSuffix = dateStr.slice(-2);
  const bnYearSuffix = enToBnNumber(currentYearSuffix);
  const fullYearStr = (() => {
    const parts = dateStr.split(/[\/\-]/);
    const yr = parts.find((p) => p.length === 4);
    return yr || `20${currentYearSuffix}`;
  })();
  const arFullYear = toArNumber(fullYearStr);

  // Robust config_json parsing
  const config = madrasah?.config_json;
  let configObj: any = config;
  if (typeof config === 'string') {
    try {
      configObj = JSON.parse(config);
    } catch (e) {
      configObj = {} as any;
    }
  }
  const safeConfig = (configObj || {}) as any;

  const hasArabicCalligraphy = Boolean(isAr && safeConfig?.arabic_calligraphy_url);
  const customArInstName = (arabicOverrides?.institutionName || '').trim();
  const useCalligraphyAsInstName = hasArabicCalligraphy && !customArInstName;

  const institutionDisplayName = isAr
    ? (customArInstName || madrasah?.name || 'اسم المؤسسة')
    : isBn
      ? (madrasah?.name || 'প্রতিষ্ঠানের নাম')
      : (safeConfig?.name_english || madrasah?.name || 'Institution Name');

  const institutionAddressDisplay = isAr
    ? (
        arabicOverrides?.institutionAddress !== undefined
          ? arabicOverrides.institutionAddress.trim()
          : (safeConfig?.address_arabic || madrasah?.address || '')
      )
    : (madrasah?.address || (isBn ? 'ঠিকানা' : 'Address'));

  const resolvedInstitutionFontSize =
    typeof institutionNameFontSize === 'number' && !Number.isNaN(institutionNameFontSize)
      ? Math.max(16, Math.min(60, institutionNameFontSize))
      : computeAutoInstitutionNameSize(institutionDisplayName, certLang);

  // Calligraphy height scales smoothly with the institution size slider (default ~68px)
  const calligraphyHeightPx =
    typeof institutionNameFontSize === 'number' && !Number.isNaN(institutionNameFontSize)
      ? Math.max(38, Math.min(108, Math.round(institutionNameFontSize * 1.9)))
      : 68;
  const calligraphyMaxWidthPct = Math.max(40, Math.min(100, Number(safeConfig?.arabic_calligraphy_width) || 85));

  const addressParts = (student.address || '').split(',').map(s => s.trim());
  const villageOrArea = addressParts[0] || '';
  const postOffice = addressParts[1] || '';
  const upazila = addressParts[2] || '';
  const district = addressParts[3] || '';

  const extraFields = extractStudentExtraFields(student);
  const resolvedFatherName = (extraFields.father_name || (student as any).father_name || '').trim();

  // Arabic resolved values (exact WYSIWYG when override is provided, otherwise safe fallback)
  const arStudentName = arabicOverrides?.studentName !== undefined ? arabicOverrides.studentName : (student.student_name || '');
  const arFatherName = arabicOverrides?.fatherName !== undefined ? arabicOverrides.fatherName : resolvedFatherName;
  const arMotherName = arabicOverrides?.motherName !== undefined ? arabicOverrides.motherName : (student.mother_name || '');
  const arClassName = arabicOverrides?.className !== undefined ? arabicOverrides.className : (student.className || '');
  const arStudentAddress = arabicOverrides?.address !== undefined ? arabicOverrides.address : (student.address || '');
  const arRollStr = student.roll ? toArNumber(String(student.roll)) : '';
  const arGpaOrGrade = student.gpa ? toArNumber(student.gpa) : '';
  const arDobStr = student.date_of_birth
    ? toArNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB'))
    : '';
  const arIssueDateStr = toArNumber(dateStr);
  const arRegNoStr = toArNumber(student.registration_number || student.admission_number || '');

  const Field = ({ value, minWidth = '150px', stretch = false, forceLtr = false }: { value: string; minWidth?: string; stretch?: boolean; forceLtr?: boolean }) => (
    <span className={`inline-block mx-2 ${isAr ? '' : '-translate-y-1'} ${stretch ? 'flex-1' : ''}`}>
      <span
        dir={forceLtr ? 'ltr' : undefined}
        className={`border-b-[1.5px] border-slate-400 px-3 text-center font-bold text-[#0f2c59] whitespace-nowrap ${stretch ? 'block w-full' : 'inline-block'}`}
        style={{
          minWidth: stretch ? undefined : minWidth,
          lineHeight: isAr ? '1.35' : '1',
          unicodeBidi: forceLtr ? 'embed' : undefined,
          fontFamily: isAr
            ? "'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', 'SolaimanLipi', serif"
            : isBn
              ? "'SolaimanLipi', 'Noto Serif Bengali', 'Tiro Bangla', serif"
              : "'Playfair Display', 'SolaimanLipi', 'Noto Serif Bengali', 'Noto Sans Bengali', serif",
          fontSize: isAr ? '21px' : '22px'
        }}
      >
        {value || '\u00A0'}
      </span>
    </span>
  );

  // Arabic gender-aware vocabulary
  const arStudentLabel = isFemale ? 'الطالبة' : 'الطالب';
  const arChildOf = isFemale ? 'بنت السيد' : 'ابن السيد';
  const arMotherOf = isFemale ? 'ووالدتها السيدة' : 'ووالدته السيدة';
  const arParticipated = isFemale ? 'قد شاركت' : 'قد شارك';
  const arPassed = isFemale ? 'ونجحت بتفوق وحصلت على تقدير / معدل' : 'ونجح بتفوق وحصل على تقدير / معدل';
  const arDobPrefix = isFemale ? 'وتاريخ ميلادها حسب سجل القبول:' : 'وتاريخ ميلاده حسب سجل القبول:';
  const arRollPoss = isFemale ? 'ورقم جلوسها:' : 'ورقم جلوسه:';
  const arRegularIs = isFemale ? 'وهي طالبة منتظمة' : 'وهو طالب منتظم';
  const arRegularWas = isFemale ? 'وقد كانت طالبة منتظمة' : 'وقد كان طالباً منتظماً';
  const arCompleted = isFemale ? 'قد أتمّت بنجاح الامتحان النهائي لصف' : 'قد أتمّ بنجاح الامتحان النهائي لصف';
  const arObtained = isFemale ? 'وحصلت على تقدير / معدل' : 'وحصل على تقدير / معدل';
  const arPaidDues = isFemale ? 'وقد سددت جميع المستحقات المالية للمؤسسة حتى تاريخ' : 'وقد سدد جميع المستحقات المالية للمؤسسة حتى تاريخ';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="w-[1122px] h-[793px] bg-white relative flex flex-col overflow-hidden box-border"
      style={{
        fontFamily: isAr
          ? "'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', 'SolaimanLipi', serif"
          : isBn
            ? "'SolaimanLipi', 'Noto Sans Bengali', sans-serif"
            : "'Inter', 'SolaimanLipi', 'Noto Sans Bengali', sans-serif"
      }}
    >
      <style>{`
        @font-face {
          font-family: 'SolaimanLipi';
          src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype'),
               url('https://cdn.jsdelivr.net/gh/maateen/bangla-web-fonts@main/fonts/solaiman-lipi/solaimanlipi-normal-v1.0.ttf') format('truetype');
          font-weight: normal;
          font-style: normal;
          font-display: swap;
        }
      `}</style>

      {/* --- Premium Classic Borders --- */}
      {/* Outer Thin Border */}
      <div className="absolute inset-0 border-[2px] border-[#0f2c59] m-4 shadow-sm" />
      {/* Main Heavy Decorative Border */}
      <div className="absolute inset-0 border-[8px] border-[#0f2c59] m-[22px]" />
      {/* Inner Elegant Gold Border */}
      <div className="absolute inset-0 border-[2px] border-[#d4af37] m-[34px]" />
      <div className="absolute inset-0 border border-[#d4af37] m-[38px]" />

      {/* --- Watermarks --- */}
      {/* Centered Institution Logo Watermark */}
      {madrasah?.logo_url && (
        <div className="absolute inset-0 flex items-center justify-center opacity-[0.04] z-0 pointer-events-none">
          <img src={madrasah.logo_url} className="w-[450px] h-[450px] object-contain grayscale mix-blend-multiply" alt="watermark" />
        </div>
      )}

      {/* --- Corner Ornaments --- */}
      {[
        { className: "top-[38px] left-[38px]" },
        { className: "top-[38px] right-[38px] rotate-90" },
        { className: "bottom-[38px] right-[38px] rotate-180" },
        { className: "bottom-[38px] left-[38px] -rotate-90" }
      ].map((corner, i) => (
        <div key={i} className={`absolute w-12 h-12 ${corner.className} z-10 pointer-events-none`}>
          <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
            <path d="M0 0 H100 V15 H15 V100 H0 V0 Z" fill="#d4af37"/>
            <path d="M25 25 H65 V30 H30 V65 H25 V25 Z" fill="#0f2c59"/>
          </svg>
        </div>
      ))}

      {/* --- Main Content --- */}
      <div className={`relative z-20 flex flex-col h-full px-20 ${isAr ? 'pt-[42px] pb-[94px]' : 'pt-[45px] pb-[100px]'} justify-between`}>

        {/* Absolute Header Layer: Serial */}
        <div className={`absolute top-[50px] ${isAr ? 'right-[65px]' : 'left-[65px]'} z-30`}>
          <div className={`text-slate-600 font-semibold ${isAr ? 'text-[15px]' : 'text-[13px] tracking-wider uppercase'} flex items-end gap-1.5`}>
            <span className={isAr ? '' : 'w-20'}>{isAr ? 'رقم التسجيل :' : isBn ? 'রেজি: নং :' : 'Reg. No:'}</span>
            <span
              dir={isAr ? 'ltr' : undefined}
              style={{ unicodeBidi: isAr ? 'embed' : undefined }}
              className="text-[#a41717] font-bold border-b border-dotted border-slate-300 w-28 text-center pb-[2px]"
            >
              {isAr ? arRegNoStr : isBn ? enToBnNumber(student.registration_number || student.admission_number || '') : (student.registration_number || student.admission_number || '')}
            </span>
          </div>
        </div>

        {/* Absolute Header Layer: Date */}
        <div className={`absolute top-[50px] ${isAr ? 'left-[65px]' : 'right-[65px]'} z-30`}>
          <div className={`text-slate-600 font-semibold ${isAr ? 'text-[15px]' : 'text-[13px] tracking-wider uppercase'} flex items-end gap-1.5`}>
            <span className={isAr ? '' : 'w-16'}>{isAr ? 'التاريخ :' : isBn ? 'তারিখ :' : 'Date:'}</span>
            <span
              dir={isAr ? 'ltr' : undefined}
              style={{ unicodeBidi: isAr ? 'embed' : undefined }}
              className="text-[#a41717] font-bold border-b border-dotted border-slate-300 w-28 text-center pb-[2px]"
            >
              {isAr ? arIssueDateStr : isBn ? enToBnNumber(dateStr) : dateStr}
            </span>
          </div>
        </div>

        {/* Institution Info */}
        <div className={`flex flex-col items-center ${isAr ? 'mb-2' : 'mb-4'} relative z-30 w-full`}>
          {isAr && (
            <p
              className="text-[19px] font-bold text-[#0f2c59] leading-none mb-1.5"
              style={{ fontFamily: "'Aref Ruqaa', 'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', serif" }}
            >
              بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ
            </p>
          )}

          {madrasah?.logo_url && (
            <img
              src={madrasah.logo_url}
              className={`${isAr ? (useCalligraphyAsInstName ? 'w-[56px] h-[56px] pb-1' : 'w-[66px] h-[66px] pb-1.5') : 'w-[85px] h-[85px] pb-2'} object-contain drop-shadow-sm mix-blend-multiply`}
              alt="Logo"
              crossOrigin="anonymous"
            />
          )}

          {useCalligraphyAsInstName ? (
            <div
              className={`w-full max-w-[760px] flex items-center justify-center ${madrasah?.logo_url ? 'mt-0.5' : 'mt-2'}`}
              style={{ height: `${calligraphyHeightPx}px` }}
            >
              <img
                src={safeConfig.arabic_calligraphy_url}
                alt={madrasah?.name || 'Arabic Calligraphy'}
                crossOrigin="anonymous"
                className="max-h-full object-contain mix-blend-multiply"
                style={{ maxWidth: `${calligraphyMaxWidthPct}%` }}
              />
            </div>
          ) : (
            <h1
              className={`font-bold text-[#0f2c59] ${isAr ? '' : 'tracking-tight'} drop-shadow-sm text-center leading-tight w-full max-w-[940px] px-2 ${madrasah?.logo_url ? 'mt-1' : (isAr ? 'mt-3' : 'mt-7')}`}
              style={{
                fontFamily: isAr
                  ? "'Aref Ruqaa', 'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', serif"
                  : isBn
                    ? "'SolaimanLipi', 'Noto Serif Bengali', 'Tiro Bangla', serif"
                    : "'Playfair Display', 'SolaimanLipi', 'Noto Serif Bengali', serif",
                fontSize: `${resolvedInstitutionFontSize}px`,
                overflowWrap: 'break-word',
                wordBreak: 'break-word'
              }}
            >
              {institutionDisplayName}
            </h1>
          )}

          {institutionAddressDisplay && (
            <h2
              className={`${isAr ? 'text-[17px]' : 'text-[16px] tracking-widest uppercase'} font-semibold text-[#8b1414] mt-1 text-center max-w-3xl`}
              style={{
                fontFamily: isAr
                  ? "'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', 'SolaimanLipi', serif"
                  : isBn
                    ? "'SolaimanLipi', 'Noto Sans Bengali', sans-serif"
                    : "'Inter', 'SolaimanLipi', 'Noto Sans Bengali', sans-serif"
              }}
            >
              {institutionAddressDisplay}
            </h2>
          )}
          <div className={`w-2/3 h-[1px] bg-gradient-to-r from-transparent via-[#d4af37] to-transparent ${isAr ? 'mt-2' : 'mt-3'} opacity-70`}></div>
        </div>

        {/* Certificate Title Area */}
        <div className={`flex flex-col items-center justify-center ${isAr ? 'mb-2' : 'mb-4'} relative z-30`}>
          <div className="border border-[#0f2c59] p-1 shadow-sm bg-white">
            <div className={`bg-[#0f2c59] text-white ${isAr ? 'px-10 py-2' : 'px-12 py-2'}`}>
              <h3
                className={`${isAr ? 'text-[30px] leading-snug' : 'text-[32px] tracking-[0.15em] leading-none uppercase'} font-black`}
                style={{
                  fontFamily: isAr
                    ? "'Aref Ruqaa', 'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', serif"
                    : isBn
                      ? "'SolaimanLipi', 'Noto Serif Bengali', 'Tiro Bangla', serif"
                      : "'Playfair Display', 'SolaimanLipi', 'Noto Serif Bengali', serif"
                }}
              >
                {title}
              </h3>
            </div>
          </div>
        </div>

        {/* Body Text */}
        <div className={`flex-1 px-8 ${isAr ? 'text-[21px]' : 'text-[19px]'} text-[#1e293b] font-medium relative z-30 flex flex-col justify-center pb-2`}>

          {type === 'testimonial' && (
            <div className="font-medium w-full text-justify" style={{ lineHeight: isAr ? '2.05' : '1.9' }}>
              {isAr ? (
                <div className="flex flex-col gap-y-1.5 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="ml-2 shrink-0">تشهد إدارة المؤسسة بأن {arStudentLabel}:</span>
                    <Field value={arStudentName} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span className="shrink-0">{arChildOf}:</span>
                    <Field value={arFatherName} minWidth="240px" stretch />
                    <span className="shrink-0">، {arMotherOf}:</span>
                    <Field value={arMotherName} minWidth="240px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '2.05' }}>
                    <span>العنوان:</span>
                    <Field value={arStudentAddress} minWidth="260px" />
                    <span>، {arRollPoss}</span>
                    <Field value={arRollStr} minWidth="80px" forceLtr />
                    <span>. {arParticipated} في الامتحان السنوي لصف</span>
                    <Field value={arClassName} minWidth="160px" />
                    <span>للعام الدراسي</span>
                    <Field value={arFullYear} minWidth="75px" forceLtr />
                    <span>م، {arPassed}</span>
                    <Field value={arGpaOrGrade} minWidth="110px" />
                    <span>. {arDobPrefix}</span>
                    <Field value={arDobStr} minWidth="135px" forceLtr />
                    <span>.</span>
                  </p>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.95' }}>
                    {isFemale
                      ? 'وخلال فترة دراستها في هذه المؤسسة كانت حسنة السيرة والسلوك ومواظبة على الدروس، ولم يثبت اشتراكها في أي عمل يخالف النظام. نسأل الله تعالى لها دوام التوفيق والنجاح في الدارين.'
                      : 'وخلال فترة دراسته في هذه المؤسسة كان حسن السيرة والسلوك ومواظباً على الدروس، ولم يثبت اشتراكه في أي عمل يخالف النظام. نسأل الله تعالى له دوام التوفيق والنجاح في الدارين.'}
                  </p>
                </div>
              ) : isBn ? (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">এই মর্মে প্রশংসাপত্র প্রদান করা যাচ্ছে যে,</span>
                    <Field value={student.student_name} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>পিতা:</span>
                    <Field value={resolvedFatherName} minWidth="260px" stretch />
                    <span>, মাতা:</span>
                    <Field value={student.mother_name || ''} minWidth="260px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>গ্রাম/এলাকা:</span>
                    <Field value={villageOrArea} minWidth="220px" />
                    <span>, ডাকঘর:</span>
                    <Field value={postOffice} minWidth="160px" />
                    <span>, উপজেলা:</span>
                    <Field value={upazila} minWidth="160px" />
                    <span>, জেলা:</span>
                    <Field value={district} minWidth="160px" />
                    <span>। রোল নং:</span>
                    <Field value={isBn ? enToBnNumber(String(student.roll || '')) : String(student.roll || '')} minWidth="90px" />
                    <span>। সে অত্র প্রতিষ্ঠান হতে ২০</span>
                    <Field value={bnYearSuffix} minWidth="60px" />
                    <span>সালের শিক্ষাবর্ষে</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>শ্রেণির চূড়ান্ত পরীক্ষায় অংশগ্রহণ করে জি.পি.এ ৫.০০ এর মধ্যে</span>
                    <Field value={student.gpa ? enToBnNumber(student.gpa) : ''} minWidth="90px" />
                    <span>অর্জন করে কৃতিত্বের সাথে উত্তীর্ণ হয়েছে।</span><br/>

                    <span className="mr-2 mt-4 inline-block">তার শিখন মূল্যায়ন ও মেধা অত্যন্ত প্রশংসনীয়। তাহার জন্ম তারিখ:</span>
                    <Field value={student.date_of_birth ? (isBn ? enToBnNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB')) : new Date(student.date_of_birth).toLocaleDateString('en-GB')) : ''} minWidth="160px" />
                    <span>। অত্র প্রতিষ্ঠানে অধ্যয়নকালে সে কোনো রাষ্ট্র বা শৃঙ্খলা বিরোধী কাজে অংশগ্রহণ করেনি। আমি তার সর্বাঙ্গীন উন্নতি ও উজ্জ্বল ভবিষ্যৎ কামনা করি।</span>
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">This testimonial is proudly presented to</span>
                    <Field value={student.name_en || student.student_name} minWidth="380px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>son/daughter of</span>
                    <Field value={resolvedFatherName} minWidth="300px" stretch />
                    <span>and</span>
                    <Field value={student.mother_name || ''} minWidth="300px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>Address:</span>
                    <Field value={student.address || ''} minWidth="340px" />
                    <span>. He/She appeared in the final examination of class</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>in the academic year 20</span>
                    <Field value={currentYearSuffix} minWidth="60px" />
                    <span>bearing Roll No.</span>
                    <Field value={student.roll ? bnToEnNumber(String(student.roll)) : ''} minWidth="90px" />
                    <span>and passed securing GPA</span>
                    <Field value={student.gpa ? bnToEnNumber(student.gpa) : ''} minWidth="90px" />
                    <span>out of 5.00. His/Her date of birth is</span>
                    <Field value={student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : ''} minWidth="160px" />
                    <span>.</span><br/>
                    <span className="mr-2 mt-3 inline-block">During his/her stay in this institution, his/her character and academic performance were found to be very good. I wish him/her every success in life.</span>
                  </p>
                </div>
              )}
            </div>
          )}

          {type === 'exam_cert' && (
            <div className="font-medium w-full text-justify animate-fadeIn" style={{ lineHeight: isAr ? '2.05' : '1.85' }}>
              {isAr ? (
                <div className="flex flex-col gap-y-1.5 w-full text-justify mt-1">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="ml-2 shrink-0">تشهد إدارة المؤسسة بأن {arStudentLabel}:</span>
                    <Field value={arStudentName} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span className="shrink-0">{arChildOf}:</span>
                    <Field value={arFatherName} minWidth="240px" stretch />
                    <span className="shrink-0">، {arMotherOf}:</span>
                    <Field value={arMotherName} minWidth="240px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '2.05' }}>
                    <span>العنوان الدائم:</span>
                    <Field value={arStudentAddress} minWidth="260px" />
                    <span>. {arCompleted}</span>
                    <Field value={arClassName} minWidth="160px" />
                    <span>من هذه المؤسسة للعام الدراسي</span>
                    <Field value={arFullYear} minWidth="75px" forceLtr />
                    <span>م، {arRollPoss}</span>
                    <Field value={arRollStr} minWidth="80px" forceLtr />
                    <span>، {arObtained}</span>
                    <Field value={arGpaOrGrade} minWidth="110px" />
                    <span>. {arDobPrefix}</span>
                    <Field value={arDobStr} minWidth="135px" forceLtr />
                    <span>.</span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    {isFemale
                      ? 'نسأل الله تعالى لها مستقبلاً مشرقاً وتوفيقاً دائماً في خدمة الدين والعلم.'
                      : 'نسأل الله تعالى له مستقبلاً مشرقاً وتوفيقاً دائماً في خدمة الدين والعلم.'}
                  </p>
                </div>
              ) : isBn ? (
                <div className="flex flex-col gap-y-1 w-full text-justify mt-2">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2 text-lg">এই মর্মে প্রত্যয়ন করা যাচ্ছে যে,</span>
                    <Field value={student.student_name} minWidth="340px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>পিতা:</span>
                    <Field value={resolvedFatherName} minWidth="280px" stretch />
                    <span>, মাতা:</span>
                    <Field value={student.mother_name || ''} minWidth="280px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.85' }}>
                    <span>স্থায়ী ঠিকানা - গ্রাম/মহল্লা:</span>
                    <Field value={villageOrArea} minWidth="240px" />
                    <span>, ডাকঘর:</span>
                    <Field value={postOffice} minWidth="160px" />
                    <span>, উপজেলা:</span>
                    <Field value={upazila} minWidth="160px" />
                    <span>, জেলা:</span>
                    <Field value={district} minWidth="160px" />
                    <span>। সে অত্র প্রতিষ্ঠান হতে ২০</span>
                    <Field value={bnYearSuffix} minWidth="60px" />
                    <span>সালের শিক্ষাবর্ষে</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>শ্রেণির চূড়ান্ত পরীক্ষায় অংশগ্রহণ করে এবং জিপিএ ৫.০০ এর মধ্যে</span>
                    <Field value={student.gpa ? enToBnNumber(student.gpa) : ''} minWidth="90px" />
                    <span>অর্জন করে কৃতিত্বের সাথে উত্তীর্ণ হয়েছে। তার রোল নম্বর ছিল</span>
                    <Field value={isBn ? enToBnNumber(String(student.roll || '')) : String(student.roll || '')} minWidth="90px" />
                    <span>। অত্র প্রতিষ্ঠানে অধ্যয়নকালে তাহার আচরণ ও শিখন মূল্যায়ন অত্যন্ত সন্তোষজনক ছিল। তাহার জন্ম তারিখ:</span>
                    <Field value={student.date_of_birth ? (isBn ? enToBnNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB')) : new Date(student.date_of_birth).toLocaleDateString('en-GB')) : ''} minWidth="165px" />
                    <span>।</span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    আমি তাহার উজ্জ্বল ভবিষ্যৎ ও সার্বিক সাফল্য কামনা করি।
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-y-1 w-full text-justify mt-2">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2 text-lg">This is to certify that</span>
                    <Field value={student.name_en || student.student_name} minWidth="380px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>son/daughter of</span>
                    <Field value={resolvedFatherName} minWidth="300px" stretch />
                    <span>and</span>
                    <Field value={student.mother_name || ''} minWidth="300px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.85' }}>
                    <span>Permanent Address - Village/Area:</span>
                    <Field value={student.address || ''} minWidth="360px" />
                    <span>. He/She has successfully completed the final examination of Class</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>from this institution in the academic year 20</span>
                    <Field value={currentYearSuffix} minWidth="60px" />
                    <span>. He/She has achieved GPA</span>
                    <Field value={student.gpa ? bnToEnNumber(student.gpa) : ''} minWidth="90px" />
                    <span> out of 5.00. His/Her Roll Number was</span>
                    <Field value={String(student.roll || '')} minWidth="90px" />
                    <span>. During his/her stay in this institution, his/her character and academic performance were found to be very good. According to the admission register, his/her date of birth is</span>
                    <Field value={student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : ''} minWidth="180px" />
                    <span>.</span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    I wish him/her every success in life.
                  </p>
                </div>
              )}
            </div>
          )}

          {type === 'attestation' && (
            <div className="font-medium w-full text-justify animate-fadeIn" style={{ lineHeight: isAr ? '2.05' : '1.85' }}>
              {isAr ? (
                <div className="flex flex-col gap-y-1.5 w-full text-justify mt-1">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="ml-2 shrink-0">تشهد إدارة المؤسسة بأن {arStudentLabel}:</span>
                    <Field value={arStudentName} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span className="shrink-0">{arChildOf}:</span>
                    <Field value={arFatherName} minWidth="240px" stretch />
                    <span className="shrink-0">، {arMotherOf}:</span>
                    <Field value={arMotherName} minWidth="240px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '2.05' }}>
                    <span>العنوان:</span>
                    <Field value={arStudentAddress} minWidth="260px" />
                    <span>، {arRollPoss}</span>
                    <Field value={arRollStr} minWidth="80px" forceLtr />
                    <span>. {arRegularIs} في صف</span>
                    <Field value={arClassName} minWidth="170px" />
                    <span>بهذه المؤسسة للعام الدراسي</span>
                    <Field value={arFullYear} minWidth="75px" forceLtr />
                    <span>م. {arDobPrefix}</span>
                    <Field value={arDobStr} minWidth="135px" forceLtr />
                    <span>. </span>
                    <span>
                      {isFemale
                        ? 'وهي طالبة مؤدبة ومجتهدة، ومشاركتها في الأنشطة العلمية والتربوية مرضية للغاية.'
                        : 'وهو طالب مؤدب ومجتهد، ومشاركته في الأنشطة العلمية والتربوية مرضية للغاية.'}
                    </span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    {isFemale
                      ? 'نسأل الله تعالى لها التوفيق والسداد في حياتها العلمية والعملية.'
                      : 'نسأل الله تعالى له التوفيق والسداد في حياته العلمية والعملية.'}
                  </p>
                </div>
              ) : isBn ? (
                <div className="flex flex-col gap-y-1 w-full text-justify mt-2">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2 text-lg">এই মর্মে প্রত্যয়ন করা যাচ্ছে যে,</span>
                    <Field value={student.student_name} minWidth="340px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>পিতা:</span>
                    <Field value={resolvedFatherName} minWidth="280px" stretch />
                    <span>, মাতা:</span>
                    <Field value={student.mother_name || ''} minWidth="280px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.85' }}>
                    <span>গ্রাম/এলাকা:</span>
                    <Field value={villageOrArea} minWidth="240px" />
                    <span>, ডাকঘর:</span>
                    <Field value={postOffice} minWidth="160px" />
                    <span>, উপজেলা:</span>
                    <Field value={upazila} minWidth="160px" />
                    <span>, জেলা:</span>
                    <Field value={district} minWidth="160px" />
                    <span>। রোল নং:</span>
                    <Field value={isBn ? enToBnNumber(String(student.roll || '')) : String(student.roll || '')} minWidth="90px" />
                    <span>। সে অত্র প্রতিষ্ঠানে ২০</span>
                    <Field value={bnYearSuffix} minWidth="60px" />
                    <span>সালের শিক্ষাবর্ষে</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>শ্রেণির একজন নিয়মিত শিক্ষার্থী। </span>
                    <span>সে অত্যন্ত নম্র, ভদ্র ও মেধাবী শিক্ষার্থী। প্রাতিষ্ঠানিক ও সহশিক্ষা কার্যক্রমে তার অংশগ্রহণ অত্যন্ত সন্তোষজনক। তাহার জন্ম তারিখ:</span>
                    <Field value={student.date_of_birth ? (isBn ? enToBnNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB')) : new Date(student.date_of_birth).toLocaleDateString('en-GB')) : ''} minWidth="165px" />
                    <span>।</span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    আমি তার সুন্দর, সমৃদ্ধ ও আলোকিত জীবনের সার্বিক সাফল্য কামনা করি।
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-y-1 w-full text-justify mt-2">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2 text-lg">This is to certify that</span>
                    <Field value={student.name_en || student.student_name} minWidth="380px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>son/daughter of</span>
                    <Field value={resolvedFatherName} minWidth="300px" stretch />
                    <span>and</span>
                    <Field value={student.mother_name || ''} minWidth="300px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.85' }}>
                    <span>Address:</span>
                    <Field value={student.address || ''} minWidth="340px" />
                    <span>. He/She is a regular student of class</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>in this institution for the academic year 20</span>
                    <Field value={currentYearSuffix} minWidth="60px" />
                    <span>. His/Her Roll No is</span>
                    <Field value={String(student.roll || '')} minWidth="90px" />
                    <span>. According to the admission register, his/her date of birth is</span>
                    <Field value={student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : ''} minWidth="180px" />
                    <span>. He/She is a polite, obedient and brilliant student. His/Her participation in academic and co-curricular activities is satisfactory.</span>
                  </p>
                  <p className="mt-2 font-bold select-none text-center text-[#0f2c59]">
                    I wish him/her success in all future endeavors.
                  </p>
                </div>
              )}
            </div>
          )}

          {type === 'character' && (
            <div className="font-medium w-full text-justify" style={{ lineHeight: isAr ? '2.05' : '1.9' }}>
              {isAr ? (
                <div className="flex flex-col gap-y-1.5 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="ml-2 shrink-0">تشهد إدارة المؤسسة بأن {arStudentLabel}:</span>
                    <Field value={arStudentName} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span className="shrink-0">{arChildOf}:</span>
                    <Field value={arFatherName} minWidth="240px" stretch />
                    <span className="shrink-0">، {arMotherOf}:</span>
                    <Field value={arMotherName} minWidth="240px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '2.05' }}>
                    <span>العنوان:</span>
                    <Field value={arStudentAddress} minWidth="260px" />
                    <span>، {arRollPoss}</span>
                    <Field value={arRollStr} minWidth="80px" forceLtr />
                    <span>. {arRegularIs} في صف</span>
                    <Field value={arClassName} minWidth="170px" />
                    <span>بهذه المؤسسة. {arDobPrefix}</span>
                    <Field value={arDobStr} minWidth="135px" forceLtr />
                    <span>.</span>
                  </p>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.95' }}>
                    {isFemale
                      ? 'وبحسب علمنا، فإن أخلاقها وسلوكها وآدابها حميدة وممتازة، ولم يثبت اشتراكها في أي عمل يخالف النظام أو الآداب العامة طوال فترة دراستها. نسأل الله تعالى لها دوام الصلاح والتوفيق في المستقبل.'
                      : 'وبحسب علمنا، فإن أخلاقه وسلوكه وآدابه حميدة وممتازة، ولم يثبت اشتراكه في أي عمل يخالف النظام أو الآداب العامة طوال فترة دراسته. نسأل الله تعالى له دوام الصلاح والتوفيق في المستقبل.'}
                  </p>
                </div>
              ) : isBn ? (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">এই মর্মে চারিত্রিক সনদপত্র প্রদান করা যাচ্ছে যে,</span>
                    <Field value={student.student_name} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>পিতা:</span>
                    <Field value={resolvedFatherName} minWidth="260px" stretch />
                    <span>, মাতা:</span>
                    <Field value={student.mother_name || ''} minWidth="260px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>গ্রাম/এলাকা:</span>
                    <Field value={villageOrArea} minWidth="220px" />
                    <span>, ডাকঘর:</span>
                    <Field value={postOffice} minWidth="160px" />
                    <span>, উপজেলা:</span>
                    <Field value={upazila} minWidth="160px" />
                    <span>, জেলা:</span>
                    <Field value={district} minWidth="160px" />
                    <span>। রোল নং:</span>
                    <Field value={isBn ? enToBnNumber(String(student.roll || '')) : String(student.roll || '')} minWidth="90px" />
                    <span>। সে অত্র প্রতিষ্ঠানের</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>শ্রেণির একজন নিয়মিত শিক্ষার্থী। </span><br/>

                    <span className="mr-2 mt-4 inline-block">আমার জানা মতে, তার স্বভাব-চরিত্র, আচার-আচরণ ও নৈতিকতা চমৎকার এবং সে একজন সৎ শিক্ষার্থী। তাহার জন্ম তারিখ:</span>
                    <Field value={student.date_of_birth ? (isBn ? enToBnNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB')) : new Date(student.date_of_birth).toLocaleDateString('en-GB')) : ''} minWidth="160px" />
                    <span>। অত্র প্রতিষ্ঠানে অধ্যয়নকালে সে কোনো রাষ্ট্র, সমাজ বা শৃঙ্খলা বিরোধী কার্যকলাপে জড়িত ছিল না। আমি তার ভবিষ্যৎ জীবনের উন্নতি ও মঙ্গল কামনা করি।</span>
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">This character certificate is issued to certify that</span>
                    <Field value={student.name_en || student.student_name} minWidth="380px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>son/daughter of</span>
                    <Field value={resolvedFatherName} minWidth="300px" stretch />
                    <span>and</span>
                    <Field value={student.mother_name || ''} minWidth="300px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>address:</span>
                    <Field value={student.address || ''} minWidth="340px" />

                    <span>, is/was a regular student of class</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>in this institution. His/Her Roll No is</span>
                    <Field value={String(student.roll || '')} minWidth="120px" />
                    <span>. According to the admission register, his/her date of birth is</span>
                    <Field value={student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : ''} minWidth="180px" />
                    <span>.</span><br/>

                    <span className="mr-2 mt-4 inline-block">To the best of my knowledge, his/her character, conduct, and moral values are excellent. He/She is an honest and responsible student. He/She was never involved in any anti-social or anti-disciplinary activities. I wish him/her all the best for his/her future.</span>
                  </p>
                </div>
              )}
            </div>
          )}

          {type === 'tc' && (
            <div className="font-medium w-full text-justify" style={{ lineHeight: isAr ? '2.05' : '1.9' }}>
              {isAr ? (
                <div className="flex flex-col gap-y-1.5 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="ml-2 shrink-0">تشهد إدارة المؤسسة بأن {arStudentLabel}:</span>
                    <Field value={arStudentName} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span className="shrink-0">{arChildOf}:</span>
                    <Field value={arFatherName} minWidth="240px" stretch />
                    <span className="shrink-0">، {arMotherOf}:</span>
                    <Field value={arMotherName} minWidth="240px" stretch />
                  </div>
                  <p className="text-justify mt-1" style={{ lineHeight: '2.05' }}>
                    <span>العنوان:</span>
                    <Field value={arStudentAddress} minWidth="260px" />
                    <span>. {arRegularWas} في صف</span>
                    <Field value={arClassName} minWidth="170px" />
                    <span>بهذه المؤسسة، {arRollPoss}</span>
                    <Field value={arRollStr} minWidth="80px" forceLtr />
                    <span>. {arPaidDues}</span>
                    <Field value={arIssueDateStr} minWidth="135px" forceLtr />
                    <span>. {arDobPrefix}</span>
                    <Field value={arDobStr} minWidth="135px" forceLtr />
                    <span>.</span>
                  </p>
                  <p className="text-justify mt-1" style={{ lineHeight: '1.95' }}>
                    {isFemale
                      ? 'وكانت أخلاقها وسلوكها حسنة، ولا مانع لدينا من انتقالها إلى مؤسسة أخرى. نتمنى لها كل التوفيق والنجاح في مستقبلها.'
                      : 'وكانت أخلاقه وسلوكه حسنة، ولا مانع لدينا من انتقاله إلى مؤسسة أخرى. نتمنى له كل التوفيق والنجاح في مستقبله.'}
                  </p>
                </div>
              ) : isBn ? (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">এতদ্বারা প্রত্যয়ন করা যাচ্ছে যে,</span>
                    <Field value={student.student_name} minWidth="320px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>পিতা:</span>
                    <Field value={resolvedFatherName} minWidth="260px" stretch />
                    <span>, মাতা:</span>
                    <Field value={student.mother_name || ''} minWidth="260px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>গ্রাম/এলাকা:</span>
                    <Field value={villageOrArea} minWidth="220px" />
                    <span>, ডাকঘর:</span>
                    <Field value={postOffice} minWidth="160px" />
                    <span>, উপজেলা:</span>
                    <Field value={upazila} minWidth="160px" />
                    <span>, জেলা:</span>
                    <Field value={district} minWidth="160px" />
                    <span>। অত্র প্রতিষ্ঠানের</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>শ্রেণির একজন নিয়মিত শিক্ষার্থী ছিল। তার রোল নং:</span>
                    <Field value={isBn ? enToBnNumber(String(student.roll || '')) : String(student.roll || '')} minWidth="120px" />
                    <span>।</span><br/>

                    <span className="mr-2 mt-4 inline-block">সে অদ্য</span>
                    <Field value={isBn ? enToBnNumber(dateStr) : dateStr} minWidth="160px" />
                    <span>তারিখ পর্যন্ত প্রতিষ্ঠানের যাবতীয় পাওনা পরিশোধ করেছে। ভর্তির রেজিষ্টার অনুযায়ী তাঁর জন্ম তারিখ</span>
                    <Field value={student.date_of_birth ? (isBn ? enToBnNumber(new Date(student.date_of_birth).toLocaleDateString('en-GB')) : new Date(student.date_of_birth).toLocaleDateString('en-GB')) : ''} minWidth="160px" />
                    <span>। </span>
                    <span>তার চরিত্র ও আচরণ ভালো। আমরা তার ভবিষ্যৎ জীবনের সাফল্য কামনা করি।</span>
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-y-1 w-full text-justify">
                  <div className="flex w-full items-baseline pb-1">
                    <span className="mr-2">This is to certify that</span>
                    <Field value={student.name_en || student.student_name} minWidth="380px" stretch />
                  </div>
                  <div className="flex w-full items-baseline pb-1">
                    <span>son/daughter of</span>
                    <Field value={resolvedFatherName} minWidth="300px" stretch />
                    <span>and</span>
                    <Field value={student.mother_name || ''} minWidth="300px" stretch />
                  </div>
                  <p className="text-justify mt-2" style={{ lineHeight: '1.9' }}>
                    <span>, was a regular student of class</span>
                    <Field value={student.className || ''} minWidth="180px" />
                    <span>in this institution. His/Her Roll No was</span>
                    <Field value={String(student.roll || '')} minWidth="120px" />
                    <span>.</span><br/>

                    <span className="mr-2 mt-4 inline-block">He/She has cleared all institutional dues up to</span>
                    <Field value={dateStr} minWidth="160px" />
                    <span>. According to the admission register, his/her date of birth is</span>
                    <Field value={student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB') : ''} minWidth="180px" />
                    <span>. His/Her character and conduct were good. We wish him/her success in future endeavors.</span>
                  </p>
                </div>
              )}
            </div>
          )}

        </div>

        {/* --- Footer Area: Signatures and Stamp --- */}
        <div className="absolute bottom-[45px] left-0 w-full flex justify-between items-end z-30 px-[100px]">

          {/* Class Teacher Signature */}
          <div className="flex flex-col items-center">
            <span className="border-b-[1.5px] border-slate-400 w-40 mb-2"></span>
            <p className={`${isAr ? 'text-[18px]' : 'text-[16px] tracking-wide'} font-bold text-[#0f2c59]`}>
              {isAr ? 'أستاذ الصف' : isBn ? 'শ্রেণি শিক্ষক' : 'Class Teacher'}
            </p>
          </div>

          {/* Principal Signature */}
          <div className="flex flex-col items-center relative">
            <div className="flex items-center justify-center relative mb-1" style={{ height: `${safeConfig?.signature_height || 45}px` }}>
              {safeConfig?.signature_url && (
                <img src={safeConfig.signature_url} style={{ height: `${safeConfig.signature_height || 45}px` }} className="object-contain mix-blend-multiply" alt="Sig" crossOrigin="anonymous" />
              )}
            </div>
            <span className="border-b-[1.5px] border-slate-400 w-48 mb-2"></span>
            <p className={`${isAr ? 'text-[18px]' : 'text-[16px] tracking-wide'} font-bold text-[#0f2c59]`}>
              {isAr ? 'مدير المؤسسة' : isBn ? 'প্রতিষ্ঠান প্রধান' : 'Head of Institution'}
            </p>
          </div>

        </div>

      </div>
    </div>
  );
};
