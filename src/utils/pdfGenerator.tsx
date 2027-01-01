import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Exam, Student, ExamSubject, Institution, SeatAssignment, Class, ClassRoutine } from '../types';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { toJpeg, toPng } from 'html-to-image';
import { ResultSheetTemplate } from '../components/pdf/ResultSheetTemplate';
import { DetailedFinalMarksheetTemplate } from '../components/pdf/DetailedFinalMarksheetTemplate';
import { CompositeProgressReportTemplate, CompositeNestedMeta } from '../components/pdf/CompositeProgressReportTemplate';
import { PremiumResultSheetTemplate } from '../components/pdf/PremiumResultSheetTemplate';
import { ClassResultTemplate } from '../components/pdf/ClassResultTemplate';
import { ClassFeeReportTemplate } from '../components/pdf/ClassFeeReportTemplate';
import { FeeReceiptTemplate, ThermalFeeReceiptTemplate } from '../components/pdf/FeeReceiptTemplate';
import { FinalResultTemplate } from '../components/pdf/FinalResultTemplate';
import { SeatPlanTemplate } from '../components/pdf/SeatPlanTemplate';
import { AttendanceReportTemplate } from '../components/pdf/AttendanceReportTemplate';
import { AccountingReportTemplate } from '../components/pdf/AccountingReportTemplate';
import { RoutinePDFTemplate } from '../components/pdf/RoutinePDFTemplate';
import { MasterRoutinePDFTemplate } from '../components/pdf/MasterRoutinePDFTemplate';
import { ExamRoutinePDFTemplate } from '../components/pdf/ExamRoutinePDFTemplate';
import { StudentListTemplate } from '../components/pdf/StudentListTemplate';
import { SystemPaymentReportTemplate } from '../components/pdf/SystemPaymentReportTemplate';
import { SubscriptionMatrixTemplate } from '../components/pdf/SubscriptionMatrixTemplate';
import { NoticePDFTemplate } from '../components/pdf/NoticePDFTemplate';
import { SyllabusPDFTemplate } from '../components/pdf/SyllabusPDFTemplate';
import { DiaryPDFTemplate } from '../components/pdf/DiaryPDFTemplate';
import { VoucherTemplate, VoucherEntryInput } from '../components/pdf/VoucherTemplate';
import { DailyClosingTemplate, DailyClosingSummaryData } from '../components/pdf/DailyClosingTemplate';
import {
    MonthlyPayrollSheetPageTemplate,
    TeacherPayslipTemplate,
} from '../components/pdf/PayrollPdfTemplate';
import {
    ConsolidatedBranchPdfPageTemplate,
    ConsolidatedReportData,
    ConsolidatedBranchBreakdown,
} from '../components/pdf/ConsolidatedBranchPdfTemplate';
import { PayrollSettings } from '../types';
import {
    TeacherPayrollRow,
    summarizePayrollRows,
} from './payrollCalculator';
import { solaimanLipiBase64 } from './fonts';
import { saveJsPdf } from './fileDownloader';
import { downloadServerPdf, wrapHtmlForPdf } from './serverPdfHelper';
import { getComponentPassMark, resolvePassMark, hasHighSchoolComponentFailure, getCombinedComponentFailureDetails, getSubjectGradeAndPoint, getOptionalBonusMarks, getBefaqGradeAndGpa, resolveResultEngine as sharedResolveResultEngine } from './resultCalculations';

export const solaimanLipiFontEmbedCSS = `
  @font-face {
    font-family: 'SolaimanLipi';
    src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype');
    font-weight: normal;
    font-style: normal;
  }
  .font-solaiman, .font-solaiman * {
    font-family: 'SolaimanLipi', 'Noto Sans Bengali', sans-serif !important;
  }
  .font-inter, .font-inter * {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
  }
`;

const CACHE_KEY_FONT = 'bengali_font_base64_v1';
let bengaliFontBase64: string | null = null;

const CACHE_KEY_AREF_RUQAA = 'aref_ruqaa_font_base64_v2';
const CACHE_KEY_AMIRI = 'amiri_font_base64_v2';
const CACHE_KEY_UTHMAN_TAHA = 'uthman_taha_font_base64_v2';
const CACHE_KEY_HIND_REGULAR = 'hind_siliguri_regular_b64_v1';
const CACHE_KEY_HIND_SEMIBOLD = 'hind_siliguri_semibold_b64_v1';
const CACHE_KEY_HIND_BOLD = 'hind_siliguri_bold_b64_v1';

let arefRuqaaFontBase64: string | null = null;
let amiriFontBase64: string | null = null;
let uthmanTahaFontBase64: string | null = null;
let hindRegularBase64: string | null = null;
let hindSemiBoldBase64: string | null = null;
let hindBoldBase64: string | null = null;
let cachedMarksheetFontCSS: string | null = null;

const fetchFontAsBase64 = async (url: string, cacheKey: string): Promise<string | null> => {
    try {
        const cached = localStorage.getItem(cacheKey);
        if (cached && cached.length > 1000) return cached;
    } catch (e) {}

    try {
        const response = await fetch(url);
        if (!response.ok) {
            console.error("Failed to fetch font from:", url);
            return null;
        }
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 8192;
        for (let i = 0; i < bytes.byteLength; i += chunkSize) {
            binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
        }
        const base64 = window.btoa(binary);
        try {
            localStorage.setItem(cacheKey, base64);
        } catch (e) {}
        return base64;
    } catch (e) {
        console.error("Failed to fetch font:", url, e);
        return null;
    }
};

const loadBengaliFont = async (doc: jsPDF) => {
    if (!bengaliFontBase64) {
        // Try Cache first
        try {
            const cached = localStorage.getItem(CACHE_KEY_FONT);
            if (cached) {
                bengaliFontBase64 = cached;
            }
        } catch(e) {}
    }

    if (!bengaliFontBase64) {
        try {
            const response = await fetch('https://cdn.jsdelivr.net/gh/googlefonts/noto-fonts@main/unhinted/ttf/NotoSansBengali/NotoSansBengali-Regular.ttf');
            if (!response.ok) {
                console.error("Failed to fetch Bengali font, status:", response.status);
                return;
            }
            const buffer = await response.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            let binary = '';
            // Process chunk by chunk to prevent Maximum call stack error
            const chunkSize = 8192;
            for (let i = 0; i < bytes.byteLength; i += chunkSize) {
                binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
            }
            bengaliFontBase64 = window.btoa(binary);
            try {
                localStorage.setItem(CACHE_KEY_FONT, bengaliFontBase64);
            } catch(e) {}
            console.log("Bengali font loaded successfully, base64 length:", bengaliFontBase64.length);
        } catch (e) {
            console.error("Failed to load Bengali font", e);
            return;
        }
    }
    doc.addFileToVFS('NotoSansBengali.ttf', bengaliFontBase64);
    doc.addFont('NotoSansBengali.ttf', 'NotoSansBengali', 'normal');
    doc.setFont('NotoSansBengali');
};

const imageCache: Record<string, string> = {};

// Helper: Load Image
const loadImage = (url: string): Promise<string> => {
    if (imageCache[url]) {
        return Promise.resolve(imageCache[url]);
    }
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.src = url;
        img.onload = () => {
            const canvas = document.createElement('canvas');
            // Prevent huge resolution images hitting memory constraints during PDF gen
            const MAX_WIDTH = 600;
            const MAX_HEIGHT = 600;
            let width = img.width;
            let height = img.height;
            if (width > height) {
              if (width > MAX_WIDTH) {
                height *= MAX_WIDTH / width;
                width = MAX_WIDTH;
              }
            } else {
              if (height > MAX_HEIGHT) {
                width *= MAX_HEIGHT / height;
                height = MAX_HEIGHT;
              }
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/png');
            imageCache[url] = dataUrl;
            resolve(dataUrl);
        };
        img.onerror = reject;
    });
};

const TRANSPARENT_PNG_PLACEHOLDER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const loadImageSafe = async (url?: string | null): Promise<string | null> => {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('data:')) return trimmed;
    if (imageCache[trimmed]) return imageCache[trimmed];

    try {
        return await loadImage(trimmed);
    } catch {
        try {
            const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(trimmed)}`;
            const res = await fetch(proxyUrl);
            if (!res.ok) return null;
            const blob = await res.blob();
            if (!blob || blob.size === 0 || !blob.type.startsWith('image/')) return null;
            const dataUrl = await new Promise<string | null>((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(blob);
            });
            if (dataUrl) {
                imageCache[trimmed] = dataUrl;
                return dataUrl;
            }
        } catch (proxyErr) {
            console.warn('Image proxy load failed:', trimmed, proxyErr);
        }
    }
    return null;
};

const prepareMarksheetMadrasah = async (madrasah: any): Promise<any> => {
    const prepared = madrasah ? { ...madrasah } : {};
    let parsedCfg: any = prepared?.config_json;
    if (typeof parsedCfg === 'string') {
        try { parsedCfg = JSON.parse(parsedCfg); } catch { parsedCfg = {}; }
    }
    parsedCfg = parsedCfg && typeof parsedCfg === 'object' ? { ...parsedCfg } : {};

    const rawLogoUrl = prepared?.logo_url || parsedCfg?.logo_url;
    const rawSigUrl = parsedCfg?.signature_url;
    const rawTeacherSigUrl = prepared?.teacher_signature_url || parsedCfg?.teacher_signature_url;
    const rawPrincipalSigUrl = prepared?.principal_signature_url || parsedCfg?.principal_signature_url;

    const [safeLogo, safeSig, safeTeacherSig, safePrincipalSig] = await Promise.all([
        loadImageSafe(rawLogoUrl),
        loadImageSafe(rawSigUrl),
        loadImageSafe(rawTeacherSigUrl),
        loadImageSafe(rawPrincipalSigUrl)
    ]);

    prepared.logo_url = safeLogo || null;
    if (parsedCfg.logo_url !== undefined) parsedCfg.logo_url = safeLogo || null;
    if (parsedCfg.signature_url !== undefined) parsedCfg.signature_url = safeSig || null;
    if (prepared.teacher_signature_url !== undefined) prepared.teacher_signature_url = safeTeacherSig || null;
    if (prepared.principal_signature_url !== undefined) prepared.principal_signature_url = safePrincipalSig || null;
    if (parsedCfg.teacher_signature_url !== undefined) parsedCfg.teacher_signature_url = safeTeacherSig || null;
    if (parsedCfg.principal_signature_url !== undefined) parsedCfg.principal_signature_url = safePrincipalSig || null;
    prepared.config_json = parsedCfg;
    return prepared;
};

const prepareMarksheetStudent = async (student: any, includePhoto: boolean): Promise<any> => {
    if (!student) return student;
    if (!includePhoto || !student.photo_url) {
        return { ...student, photo_url: null };
    }
    const safePhoto = await loadImageSafe(student.photo_url);
    return { ...student, photo_url: safePhoto };
};

const waitForElementReady = async (rootEl: HTMLElement, extraDelayMs: number = 350): Promise<void> => {
    try {
        if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
            await Promise.race([
                (document as any).fonts.ready,
                new Promise(resolve => setTimeout(resolve, 1200))
            ]);
        }
    } catch {}

    const imgs = Array.from(rootEl.querySelectorAll('img'));
    await Promise.all(
        imgs.map(
            (img) =>
                new Promise<void>((resolve) => {
                    if (img.complete) return resolve();
                    const timer = setTimeout(resolve, 1500);
                    img.onload = () => { clearTimeout(timer); resolve(); };
                    img.onerror = () => { clearTimeout(timer); resolve(); };
                })
        )
    );
    await new Promise(resolve => setTimeout(resolve, extraDelayMs));
};

const getMarksheetFontEmbedCSS = async (): Promise<string> => {
    if (cachedMarksheetFontCSS) return cachedMarksheetFontCSS;

    const [reg, semi, bold] = await Promise.all([
        hindRegularBase64
            ? Promise.resolve(hindRegularBase64)
            : fetchFontAsBase64(
                  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/hindsiliguri/HindSiliguri-Regular.ttf',
                  CACHE_KEY_HIND_REGULAR
              ),
        hindSemiBoldBase64
            ? Promise.resolve(hindSemiBoldBase64)
            : fetchFontAsBase64(
                  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/hindsiliguri/HindSiliguri-SemiBold.ttf',
                  CACHE_KEY_HIND_SEMIBOLD
              ),
        hindBoldBase64
            ? Promise.resolve(hindBoldBase64)
            : fetchFontAsBase64(
                  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/hindsiliguri/HindSiliguri-Bold.ttf',
                  CACHE_KEY_HIND_BOLD
              ),
    ]);

    if (reg) hindRegularBase64 = reg;
    if (semi) hindSemiBoldBase64 = semi;
    if (bold) hindBoldBase64 = bold;

    const hindFaces: string[] = [];
    if (hindRegularBase64) {
        hindFaces.push(`
          @font-face {
            font-family: 'Hind Siliguri';
            src: url('data:font/ttf;base64,${hindRegularBase64}') format('truetype');
            font-weight: 400;
            font-style: normal;
          }
        `);
    }
    if (hindSemiBoldBase64) {
        hindFaces.push(`
          @font-face {
            font-family: 'Hind Siliguri';
            src: url('data:font/ttf;base64,${hindSemiBoldBase64}') format('truetype');
            font-weight: 500 600;
            font-style: normal;
          }
        `);
    }
    if (hindBoldBase64) {
        hindFaces.push(`
          @font-face {
            font-family: 'Hind Siliguri';
            src: url('data:font/ttf;base64,${hindBoldBase64}') format('truetype');
            font-weight: 700 900;
            font-style: normal;
          }
        `);
    }

    const css = `
      ${hindFaces.join('\n')}
      @font-face {
        font-family: 'SolaimanLipi';
        src: url('data:font/ttf;base64,${solaimanLipiBase64}') format('truetype');
        font-weight: 400;
        font-style: normal;
      }
      .font-marksheet-unified, .font-marksheet-unified *,
      .font-solaiman, .font-solaiman *,
      .font-inter, .font-inter * {
        font-family: 'Hind Siliguri', 'SolaimanLipi', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
        font-synthesis: weight style;
      }
      .font-marksheet-unified .font-bold,
      .font-marksheet-unified .font-extrabold,
      .font-marksheet-unified .font-black,
      .font-marksheet-unified th,
      .font-marksheet-unified strong {
        font-weight: 700 !important;
      }
    `;

    // Only cache permanently when Hind Siliguri Bold loaded so a transient offline error can retry later
    if (hindBoldBase64) {
        cachedMarksheetFontCSS = css;
    }
    return css;
};

const captureMarksheetPage = async (
    el: HTMLElement,
    preferFormat: 'png' | 'jpeg' = 'png',
    pixelRatio: number = 2.5,
    captureWidth: number = 794,
    captureHeight: number = 1123
): Promise<string> => {
    const marksheetFontCSS = await getMarksheetFontEmbedCSS();
    const captureOpts = {
        pixelRatio,
        backgroundColor: '#ffffff',
        width: captureWidth,
        height: captureHeight,
        skipFonts: true,
        fontEmbedCSS: marksheetFontCSS,
        imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
        style: {
            boxShadow: 'none',
            transform: 'scale(1)',
            transformOrigin: 'top left',
        },
    };

    if (preferFormat === 'png') {
        try {
            return await toPng(el, captureOpts);
        } catch (pngErr) {
            console.warn('Marksheet toPng failed, falling back to toJpeg:', pngErr);
            return await toJpeg(el, { ...captureOpts, pixelRatio: Math.min(pixelRatio, 2), quality: 0.95 });
        }
    }

    try {
        return await toJpeg(el, { ...captureOpts, quality: 0.95 });
    } catch (jpegErr) {
        console.warn('Marksheet toJpeg failed, falling back to toPng:', jpegErr);
        return await toPng(el, { ...captureOpts, pixelRatio: Math.min(pixelRatio, 2) });
    }
};

const addCapturedImageToPdf = (
    doc: jsPDF,
    imgData: string,
    x: number,
    y: number,
    width: number,
    height: number
) => {
    const format = imgData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    doc.addImage(imgData, format, x, y, width, height, undefined, 'FAST');
};

// --- ATTENDANCE REPORT GENERATOR ---
export const generateAttendanceReportPDF = async (
    reportData: any[],
    madrasah: any,
    className: string,
    month: string,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(5);
    
    // Load Calligraphy image if available
    let calligraphyBase64: string | null = null;
    const calligraphyUrl = madrasah?.config_json?.arabic_calligraphy_url;
    if (calligraphyUrl) {
        try {
            // Fetch fresh every time for calligraphy to ensure updates reflect immediately
            const response = await fetch(calligraphyUrl);
            if (response.ok) {
                const buffer = await response.arrayBuffer();
                const bytes = new Uint8Array(buffer);
                let binary = '';
                const chunkSize = 8192;
                for (let i = 0; i < bytes.byteLength; i += chunkSize) {
                    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
                }
                calligraphyBase64 = window.btoa(binary);
            }
        } catch (e) {
            console.error("Failed to fetch calligraphy image", e);
        }
    }

    // Load Arabic Fonts as Base64 to bypass CORS constraints inside HTML-to-Image SVG Canvas context
    let localAref = arefRuqaaFontBase64;
    let localAmiri = amiriFontBase64;
    let localUthman = uthmanTahaFontBase64;
    
    try {
        if (!localAref) {
            localAref = await fetchFontAsBase64(
                'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/arefruqaa/ArefRuqaa-Regular.ttf',
                CACHE_KEY_AREF_RUQAA
            );
            arefRuqaaFontBase64 = localAref;
        }
        if (!localAmiri) {
            localAmiri = await fetchFontAsBase64(
                'https://fonts.gstatic.com/l/font?kit=J7aRnpd8CGxBHqUo&skey=159039cc026b7e65&v=v30',
                CACHE_KEY_AMIRI
            );
            amiriFontBase64 = localAmiri;
        }
        if (!localUthman) {
            const sources = [
                'https://fonts.gstatic.com/l/font?kit=4UaZrFhTvxVnHDvUkUiHg8jprP4DCwI&skey=dedc87abea7dfb07&v=v21', // Scheherazade New (gorgeous classic Quran Naskh style)
                'https://fonts.gstatic.com/l/font?kit=RrQ5bpV-9Dd1b1OAGA6M9PkyDuVBePeKNaxcsss0Y7bwvc5krQ&skey=bacb52bf696c6ae6&v=v44' // Noto Naskh Arabic (clean Quran style)
            ];
            
            for (const url of sources) {
                try {
                    const fetched = await fetchFontAsBase64(url, CACHE_KEY_UTHMAN_TAHA);
                    if (fetched && fetched.length > 1000) {
                        localUthman = fetched;
                        console.log(`Successfully pre-loaded Uthmanic font from: ${url}`);
                        break;
                    }
                } catch (e) {
                    console.warn(`Failed to pre-load Uthmanic font from: ${url}`, e);
                }
            }
            uthmanTahaFontBase64 = localUthman;
        }
    } catch (err) {
        console.error("Error pre-loading Arabic fonts for PDF generation:", err);
    }
    
    onProgress?.(15);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <AttendanceReportTemplate 
                    reportData={reportData} 
                    madrasah={madrasah} 
                    className={className} 
                    month={month} 
                    lang={lang} 
                    arefRuqaaFontBase64={localAref}
                    amiriFontBase64={localAmiri}
                    uthmanTahaFontBase64={localUthman}
                    arabicCalligraphyBase64={calligraphyBase64}
                />
            </div>
        );
        setTimeout(resolve, 1500); 
    });
    onProgress?.(30);

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    const wrapper = container.querySelector('#pdf-wrapper');
    if (wrapper && wrapper.children.length > 0) {
        const pages = Array.from(wrapper.children).filter(el => el.tagName !== 'STYLE');
        
        for (let i = 0; i < pages.length; i++) {
            const pageElement = pages[i] as HTMLElement;
            
            const imgData = await toJpeg(pageElement, {
                pixelRatio: 1.5,
        quality: 0.8,
                backgroundColor: '#ffffff',
                width: 794, 
                height: 1123, 
            });

            if (i > 0) doc.addPage();
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
            onProgress?.(30 + Math.floor(((i + 1) / pages.length) * 65));
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, `Attendance_Report_${className}_${month}.pdf`);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};
// --- SEAT PLAN GENERATOR ---
export const generateSeatPlanPDF = async (
    assignments: any[],
    madrasah: any,
    templateId: string = 'list',
    lang: 'en' | 'bn' = 'en',
    examName?: string,
    onProgress?: (progress: number) => void
) => {
    onProgress?.(5);

    // Preload institution logo & signature as Base64 Data URLs so html-to-image never drops them due to CORS
    let preparedMadrasah = madrasah ? { ...madrasah } : {};
    let parsedCfg: any = preparedMadrasah?.config_json;
    if (typeof parsedCfg === 'string') {
        try { parsedCfg = JSON.parse(parsedCfg); } catch { parsedCfg = {}; }
    }
    parsedCfg = parsedCfg && typeof parsedCfg === 'object' ? { ...parsedCfg } : {};

    const rawLogoUrl = preparedMadrasah?.logo_url || parsedCfg?.logo_url;
    if (rawLogoUrl && typeof rawLogoUrl === 'string' && !rawLogoUrl.startsWith('data:')) {
        try {
            const logoDataUrl = await loadImage(rawLogoUrl);
            preparedMadrasah.logo_url = logoDataUrl;
            parsedCfg.logo_url = logoDataUrl;
        } catch (e) {
            console.warn('Could not convert seat plan logo to Data URL, using original URL:', e);
        }
    }

    const rawSigUrl = parsedCfg?.signature_url;
    if (rawSigUrl && typeof rawSigUrl === 'string' && !rawSigUrl.startsWith('data:')) {
        try {
            parsedCfg.signature_url = await loadImage(rawSigUrl);
        } catch (e) {
            console.warn('Could not convert seat plan signature to Data URL:', e);
        }
    }
    preparedMadrasah.config_json = parsedCfg;

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(<SeatPlanTemplate assignments={assignments} madrasah={preparedMadrasah} templateId={templateId} lang={lang} examName={examName} />);
        setTimeout(resolve, 1500); // Give more time for fonts/images to render
    });
    onProgress?.(25);

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    // The template groups by room, so we can iterate over the room divs
    const wrapper = container.firstElementChild;
    if (wrapper && wrapper.children.length > 0) {
        const roomDivs = Array.from(wrapper.children);
        
        for (let i = 0; i < roomDivs.length; i++) {
            const roomElement = roomDivs[i] as HTMLElement;
            
            const imgData = await toPng(roomElement, {
                pixelRatio: 4, // Higher resolution for sharpness
                backgroundColor: '#ffffff',
                width: 794,
                height: 1123,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
                style: {
                    transform: 'scale(1)',
                    transformOrigin: 'top left'
                }
            });

            if (i > 0) doc.addPage();
            doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'SLOW');
            onProgress?.(25 + Math.floor(((i + 1) / roomDivs.length) * 70));
        }
    } else {
        // Fallback if structure is different
        const imgData = await toPng(container.firstElementChild as HTMLElement, {
            pixelRatio: 3,
            backgroundColor: '#ffffff',
            fontEmbedCSS: solaimanLipiFontEmbedCSS,
        });
        doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'SLOW');
        onProgress?.(90);
    }
    
    onProgress?.(98);
    root.unmount();
    document.body.removeChild(container);
    
    await saveJsPdf(doc, `seat-plan-${templateId}.pdf`);
    onProgress?.(100);
};

// --- RESULT GENERATOR ---
export const generateResultPDF = async (
    student: any,
    exam: any,
    marks: any[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    _templateId: 'classic' | 'premium' = 'classic'
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;
    const preparedStudent = await prepareMarksheetStudent(student, includePhoto);
    onProgress?.(25);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '794px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(<ResultSheetTemplate student={preparedStudent} exam={exam} marks={marks} madrasah={preparedMadrasah} lang={lang} />);
            setTimeout(resolve, 150);
        });
        await waitForElementReady(container, 450);
        onProgress?.(55);

        const targetEl = (container.querySelector('.pdf-page-container') || container.firstElementChild) as HTMLElement;
        const imgData = await captureMarksheetPage(targetEl, 'png', 2.5);

        onProgress?.(85);
        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);

        onProgress?.(98);
        const safeName = (student.student_name || student.name || 'Student').replace(/[\/\\:*?"<>|]/g, '_').trim() || 'Student';
        await saveJsPdf(doc, `Result_${safeName}.pdf`);
        onProgress?.(100);
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

export const generateMassMarksheetPDF = async (
    preppedStudents: any[],
    exam: any,
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    _templateId: 'classic' | 'premium' = 'classic',
    layoutMode: 'a4_one' | 'a4_two' = 'a4_one'
) => {
    onProgress?.(2);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;

    const preparedList: any[] = [];
    const BATCH_SIZE = 6;
    for (let i = 0; i < preppedStudents.length; i += BATCH_SIZE) {
        const chunk = preppedStudents.slice(i, i + BATCH_SIZE);
        const resolvedChunk = await Promise.all(
            chunk.map(async (std) => ({
                ...std,
                info: await prepareMarksheetStudent(std.info, includePhoto)
            }))
        );
        preparedList.push(...resolvedChunk);
    }
    onProgress?.(12);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '794px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="pdf-wrapper">
                    {preparedList.map((std, idx) => (
                        <div key={idx} className="pdf-page-container">
                            <ResultSheetTemplate
                                student={std.info}
                                exam={exam}
                                marks={std.marks}
                                madrasah={preparedMadrasah}
                                lang={lang}
                            />
                        </div>
                    ))}
                </div>
            );
            setTimeout(resolve, 250);
        });
        await waitForElementReady(container, 500);
        onProgress?.(22);

        const preferFmt: 'png' | 'jpeg' = preparedList.length > 15 ? 'jpeg' : 'png';
        const ratio = preparedList.length > 25 ? 1.8 : 2.2;
        const safeExamName = (exam?.exam_name || 'All').replace(/[\/\\:*?"<>|]/g, '_').trim() || 'All';

        if (layoutMode === 'a4_one') {
            const doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();

            const wrapper = container.querySelector('#pdf-wrapper');
            if (wrapper && wrapper.children.length > 0) {
                const pages = Array.from(wrapper.children);
                for (let i = 0; i < pages.length; i++) {
                    const pageElement = (pages[i].querySelector('.print-container') || pages[i]) as HTMLElement;
                    const imgData = await captureMarksheetPage(pageElement, preferFmt, ratio);
                    if (i > 0) doc.addPage('a4', 'p');
                    addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                    onProgress?.(22 + Math.floor(((i + 1) / pages.length) * 73));
                }
            }
            onProgress?.(98);
            await saveJsPdf(doc, `Mass_Marksheets_${safeExamName}.pdf`);
            onProgress?.(100);
            return;
        }

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        const wrapper = container.querySelector('#pdf-wrapper');
        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children);
            for (let i = 0; i < pages.length; i++) {
                const pageElement = (pages[i].querySelector('.print-container') || pages[i]) as HTMLElement;
                const imgData = await captureMarksheetPage(pageElement, preferFmt, ratio);

                const isLeft = (i % 2 === 0);
                if (i > 0 && isLeft) {
                    doc.addPage();
                }

                const hw = pageWidth / 2;
                addCapturedImageToPdf(doc, imgData, isLeft ? 0 : hw, 0, hw, pageHeight);
                onProgress?.(22 + Math.floor(((i + 1) / pages.length) * 73));
            }
        }

        onProgress?.(98);
        await saveJsPdf(doc, `Mass_Marksheets_${safeExamName}.pdf`);
        onProgress?.(100);
    } catch (err) {
        console.error("Error in generateMassMarksheetPDF:", err);
        throw err;
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

export const resolveResultEngine = sharedResolveResultEngine;

// --- CLASS RESULT GENERATOR ---
export const generateClassResultPDF = async (
    exam: any,
    subjects: any[],
    students: any[],
    marksData: any,
    madrasah: { name: string, config_json?: any, institution_type?: string, [key: string]: any },
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    templateId: 'classic' | 'premium' = 'classic'
) => {
    onProgress?.(5);

    let configObj = madrasah?.config_json as any;
    if (typeof configObj === 'string') {
        try { configObj = JSON.parse(configObj); } catch (e) { configObj = {}; }
    }
    const config = (typeof configObj === 'object' && configObj !== null) ? configObj : {};
    const { isBefaq, isHighSchool, effectiveEngine } = resolveResultEngine(exam, madrasah);
    const resultSystem = isHighSchool
        ? 'high_school'
        : (isBefaq
            ? 'befaq'
            : (config.result_system === 'high_school' ? 'grading' : (config.result_system || 'grading')));
    const optTotalMode = config?.optional_subject_total_mode || 'include';
    const examToUse = { ...exam, is_befaq: isBefaq, result_engine: effectiveEngine };

    // Pre-calculate totals, GPA, rank
    const calculatedStudents = students.map((student, sIdx) => {
        const studentMarks = marksData[student.id] || {};
        if (isBefaq && (examToUse as any)?._usePrecomputedRankings && student._hasFailed !== undefined) {
            const rawAtt = studentMarks['attendance'] || config.exam_manual_attendance?.[exam?.id]?.[student.id] || student.attendance || '0';
            const stdAtt = parseFloat(String(rawAtt).replace(/[^0-9.]/g, '')) || 0;
            if (sIdx % 10 === 0) onProgress?.(5 + Math.floor((sIdx / students.length) * 15));
            return {
                ...student,
                _att: stdAtt
            };
        }
        let total = 0;
        let totalPossible = 0;
        let hasFailed = false;

        let pointsSum = 0;
        let numMainSubjects = 0;

        const processedSubjectIds = new Set<string>();

        subjects.forEach(s => {
            if (processedSubjectIds.has(s.id)) return;

            const studentOptSubId = config?.exam_student_optional_subjects?.[exam?.id]?.[student.id] 
              || config?.class_student_optional_subjects?.[exam?.class_id]?.[student.id];

            const isSubOptional = (resultSystem === 'high_school' && studentOptSubId !== undefined)
              ? (studentOptSubId === s.id)
              : !!s.is_optional;

            // Handle paired subjects (consistent with SchoolResultEngine across non-Befaq systems)
            const children = !isBefaq && s.id
              ? subjects.filter(child => child !== s && Boolean(child.pair_with_id) && String(child.pair_with_id) === String(s.id))
              : [];
            const isParent = children.length > 0;
            const isChild = !isBefaq && Boolean(s.pair_with_id);

            if (isChild) {
                // Individual marks for child will be processed but they don't contribute to GPA here
                // (they will be handled when their parent is processed)
                return;
            }

            if (isParent) {
                let combinedObtained = 0;
                const rawParentFull = Number(s.full_marks ?? s.total_marks);
                const parentFull = !isNaN(rawParentFull) && rawParentFull > 0 ? rawParentFull : 100;
                let combinedFull = parentFull;
                let combinedFailed = false;

                // Parent marks
                const rawMP = studentMarks[s.id];
                const mP = (rawMP && typeof rawMP === 'object') ? rawMP.obtained : rawMP;
                const markValP = mP !== undefined && mP !== null && mP !== '' ? Number(mP) : 0;
                combinedObtained += markValP;

                // Children marks
                children.forEach(child => {
                    const rawMC = studentMarks[child.id];
                    const mC = (rawMC && typeof rawMC === 'object') ? rawMC.obtained : rawMC;
                    const markValC = mC !== undefined && mC !== null && mC !== '' ? Number(mC) : 0;
                    combinedObtained += markValC;
                    const rawChildFull = Number(child.full_marks ?? child.total_marks);
                    combinedFull += !isNaN(rawChildFull) && rawChildFull > 0 ? rawChildFull : 100;
                    processedSubjectIds.add(child.id);
                });

                // Check Combined CQ/MCQ/Practical pass marks across paired papers (only when configured)
                if (resultSystem === 'high_school') {
                    const combinedCompFail = getCombinedComponentFailureDetails(
                        [s, ...children],
                        [
                            {
                                cq: studentMarks[`${s.id}_cq`],
                                mcq: studentMarks[`${s.id}_mcq`],
                                practical: studentMarks[`${s.id}_practical`],
                                ct: studentMarks[`${s.id}_ct`]
                            },
                            ...children.map(child => ({
                                cq: studentMarks[`${child.id}_cq`],
                                mcq: studentMarks[`${child.id}_mcq`],
                                practical: studentMarks[`${child.id}_practical`],
                                ct: studentMarks[`${child.id}_ct`]
                            }))
                        ]
                    );
                    if (combinedCompFail.anyFailed) {
                        combinedFailed = true;
                    }
                }

                // Overall combined pass using sum of each paired paper's resolved pass mark
                const combinedPassMark = [s, ...children].reduce((sum, pSub) => {
                    const rawPFull = Number(pSub.full_marks ?? pSub.total_marks);
                    const pFull = !isNaN(rawPFull) && rawPFull > 0 ? rawPFull : 100;
                    return sum + resolvePassMark(pSub.pass_marks ?? pSub.passing_marks, pFull);
                }, 0);
                if (combinedObtained < combinedPassMark) combinedFailed = true;

                const pct = (combinedObtained / combinedFull) * 100;
                const { gpa: gpStr } = getSubjectGradeAndPoint(pct, !combinedFailed);
                const gp = parseFloat(gpStr);

                if (!isBefaq && combinedFailed && !isSubOptional) hasFailed = true;

                if (!isSubOptional || optTotalMode === 'include') {
                    total += combinedObtained;
                    totalPossible += combinedFull;
                } else if (optTotalMode === 'bonus_above_40') {
                    total += getOptionalBonusMarks(combinedObtained, combinedFull);
                }

                if (isSubOptional) {
                    if (gp > 2) pointsSum += (gp - 2);
                } else {
                    pointsSum += gp;
                    numMainSubjects++;
                }
                processedSubjectIds.add(s.id);

            } else {
                // Standard subject
                const rawM = studentMarks[s.id];
                const m = (rawM && typeof rawM === 'object') ? rawM.obtained : rawM;
                const rawFull = Number(s.full_marks ?? s.total_marks);
                const fullMarkValue = !isNaN(rawFull) && rawFull > 0 ? rawFull : 100;
                const passMarkValue = resolvePassMark(s.pass_marks ?? s.passing_marks, fullMarkValue);
                const isOptional = isSubOptional;

                if (m !== undefined && m !== null && m !== '') {
                    const markVal = Number(m);
                    let failed = markVal < passMarkValue;

                    if (resultSystem === 'high_school') {
                        if (hasHighSchoolComponentFailure(s, {
                            cq: studentMarks[`${s.id}_cq`],
                            mcq: studentMarks[`${s.id}_mcq`],
                            practical: studentMarks[`${s.id}_practical`],
                            ct: studentMarks[`${s.id}_ct`]
                        })) {
                            failed = true;
                        }
                    }

                    const isOptionalEffectively = isOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');
                    if (!isBefaq && !isOptionalEffectively && failed) hasFailed = true;

                    const pct = (markVal / fullMarkValue) * 100;
                    let gp = 0.00;
                    if (!failed) {
                        if (pct >= 80) gp = 5.00;
                        else if (pct >= 70) gp = 4.00;
                        else if (pct >= 60) gp = 3.50;
                        else if (pct >= 50) gp = 3.00;
                        else if (pct >= 40) gp = 2.00;
                        else gp = 1.00;
                    }

                    if (!isOptionalEffectively || optTotalMode === 'include') {
                        total += markVal;
                        totalPossible += fullMarkValue;
                    } else if (optTotalMode === 'bonus_above_40') {
                        total += getOptionalBonusMarks(markVal, fullMarkValue);
                    }

                    if (resultSystem === 'grading_optional' || resultSystem === 'high_school') {
                        if (!isOptional) {
                            pointsSum += gp;
                            numMainSubjects++;
                        } else if (gp > 2) {
                            pointsSum += (gp - 2);
                        }
                    } else {
                        pointsSum += gp;
                        numMainSubjects++;
                    }
                } else {
                    const isOptionalEffectively = isOptional && (resultSystem === 'grading_optional' || resultSystem === 'high_school');
                    if (!isOptionalEffectively) {
                        if (!isBefaq && passMarkValue > 0) hasFailed = true;
                        totalPossible += fullMarkValue;
                        numMainSubjects++;
                    }
                }
                processedSubjectIds.add(s.id);
            }
        });
        
        const hasAnyMark = subjects.some(s => {
            const rawM = studentMarks[s.id];
            const m = (rawM && typeof rawM === 'object') ? rawM.obtained : rawM;
            return m !== undefined && m !== '' && m !== null;
        });
        const avgPercentage = totalPossible > 0 ? (total / totalPossible) * 100 : (subjects.length > 0 ? (total / subjects.length) : 0);
        
        let gpa = '0.00';
        let grade = 'F';

        if (isBefaq) {
            const befaqRes = getBefaqGradeAndGpa(avgPercentage);
            grade = befaqRes.grade;
            gpa = befaqRes.gpa;
            hasFailed = befaqRes.failed;
        } else if (numMainSubjects > 0) {
            if (!hasFailed) {
                if (resultSystem === 'grading' || resultSystem === 'grading_optional' || resultSystem === 'high_school') {
                    let avgGp = pointsSum / numMainSubjects;
                    if (avgGp > 5.0) avgGp = 5.0;
                    gpa = avgGp.toFixed(2);
                    if (avgGp >= 5.0) grade = 'A+';
                    else if (avgGp >= 4.0) grade = 'A';
                    else if (avgGp >= 3.5) grade = 'A-';
                    else if (avgGp >= 3.0) grade = 'B';
                    else if (avgGp >= 2.0) grade = 'C';
                    else if (avgGp >= 1.0) grade = 'D';
                    else grade = 'F';
                } else {
                    const overallPct = totalPossible > 0 ? (total / totalPossible) * 100 : 0;
                    if (overallPct >= 80) { gpa = '5.00'; grade = 'A+'; }
                    else if (overallPct >= 70) { gpa = '4.00'; grade = 'A'; }
                    else if (overallPct >= 60) { gpa = '3.50'; grade = 'A-'; }
                    else if (overallPct >= 50) { gpa = '3.00'; grade = 'B'; }
                    else if (overallPct >= 40) { gpa = '2.00'; grade = 'C'; }
                    else if (overallPct >= 33) { gpa = '1.00'; grade = 'D'; }
                }
            }
        }
        
        if (sIdx % 10 === 0) onProgress?.(5 + Math.floor((sIdx / students.length) * 15));

        const rawAtt = studentMarks['attendance'] || config.exam_manual_attendance?.[exam?.id]?.[student.id] || student.attendance || '0';
        const stdAtt = parseFloat(String(rawAtt).replace(/[^0-9.]/g, '')) || 0;

        const cleanAvg = ((Math.round(avgPercentage * 10) / 10) % 1 === 0)
            ? String(Math.round(avgPercentage))
            : (Math.round(avgPercentage * 10) / 10).toFixed(1);

        return {
            ...student,
            _total: hasAnyMark ? total : '',
            _avg: hasAnyMark ? cleanAvg : '',
            _gpa: hasAnyMark ? (isBefaq ? `${cleanAvg}%` : gpa) : '',
            _grade: hasAnyMark ? grade : '',
            _division: hasAnyMark ? grade : '',
            _hasFailed: hasAnyMark ? hasFailed : true,
            _hasAnyMark: hasAnyMark,
            _att: stdAtt
        };
    });

    const meritMode = config.merit_ranking_mode || 'total_marks_first';

    if (!(isBefaq && (examToUse as any)?._usePrecomputedRankings)) {
    // Sort by rank logic
    const validForRank = calculatedStudents.filter(s => s._hasAnyMark);
    validForRank.sort((a, b) => {
        if (a._hasFailed && !b._hasFailed) return 1;
        if (!a._hasFailed && b._hasFailed) return -1;
        
        if (meritMode === 'gpa_first') {
            const gpaA = parseFloat(a._gpa) || 0;
            const gpaB = parseFloat(b._gpa) || 0;
            const gpaDiff = gpaB - gpaA;
            if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

            const totalDiff = (Number(b._total) || 0) - (Number(a._total) || 0);
            if (Math.abs(totalDiff) > 0.001) return totalDiff;

            const attA = typeof a._att === 'number' ? a._att : (parseFloat(String(a._att || '0').replace(/[^0-9.]/g, '')) || 0);
            const attB = typeof b._att === 'number' ? b._att : (parseFloat(String(b._att || '0').replace(/[^0-9.]/g, '')) || 0);
            const attDiff = attB - attA;
            if (Math.abs(attDiff) > 0.001) return attDiff;

            const rollA = typeof a.roll === 'string' ? parseInt(a.roll) || 0 : (a.roll || 0);
            const rollB = typeof b.roll === 'string' ? parseInt(b.roll) || 0 : (b.roll || 0);
            return rollA - rollB;
        } else if (meritMode === 'total_marks_first') {
            const totalDiff = (Number(b._total) || 0) - (Number(a._total) || 0);
            if (Math.abs(totalDiff) > 0.001) return totalDiff;

            const gpaA = parseFloat(a._gpa) || 0;
            const gpaB = parseFloat(b._gpa) || 0;
            const gpaDiff = gpaB - gpaA;
            if (Math.abs(gpaDiff) > 0.001) return gpaDiff;

            const attA = typeof a._att === 'number' ? a._att : (parseFloat(String(a._att || '0').replace(/[^0-9.]/g, '')) || 0);
            const attB = typeof b._att === 'number' ? b._att : (parseFloat(String(b._att || '0').replace(/[^0-9.]/g, '')) || 0);
            const attDiff = attB - attA;
            if (Math.abs(attDiff) > 0.001) return attDiff;

            const rollA = typeof a.roll === 'string' ? parseInt(a.roll) || 0 : (a.roll || 0);
            const rollB = typeof b.roll === 'string' ? parseInt(b.roll) || 0 : (b.roll || 0);
            return rollA - rollB;
        } else {
            const totalDiff = (Number(b._total) || 0) - (Number(a._total) || 0);
            if (Math.abs(totalDiff) > 0.001) return totalDiff;
            const rollA = typeof a.roll === 'string' ? parseInt(a.roll) || 0 : (a.roll || 0);
            const rollB = typeof b.roll === 'string' ? parseInt(b.roll) || 0 : (b.roll || 0);
            return rollA - rollB;
        }
    });

    let currentRank = 1;
    let rankedCount = 0;
    validForRank.forEach((std) => {
        if (rankedCount > 0) {
            const prev = validForRank[rankedCount - 1];
            let isTie = false;
            if (meritMode === 'gpa_first' || meritMode === 'total_marks_first') {
                const attPrev = typeof prev._att === 'number' ? prev._att : (parseFloat(String(prev._att || '0').replace(/[^0-9.]/g, '')) || 0);
                const attStd = typeof std._att === 'number' ? std._att : (parseFloat(String(std._att || '0').replace(/[^0-9.]/g, '')) || 0);

                isTie = (
                    prev._hasFailed === std._hasFailed &&
                    Math.abs((parseFloat(prev._gpa) || 0) - (parseFloat(std._gpa) || 0)) < 0.001 &&
                    Math.abs((Number(prev._total) || 0) - (Number(std._total) || 0)) < 0.001 &&
                    Math.abs(attPrev - attStd) < 0.001
                );
            } else {
                isTie = (
                    prev._hasFailed === std._hasFailed &&
                    Math.abs((Number(prev._total) || 0) - (Number(std._total) || 0)) < 0.001
                );
            }
            if (!isTie) {
                currentRank++;
            }
        }
        rankedCount++;
        std._rank = currentRank;
    });

    calculatedStudents.forEach(std => {
        if (!std._hasAnyMark) {
            std._rank = '';
        }
    });
    }

    // Sort back by roll for the sheet
    const parseRollNum = (r: any) => {
        const normalized = String(r ?? '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
        const n = parseInt(normalized, 10);
        return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
    };
    calculatedStudents.sort((a, b) => {
        const diff = parseRollNum(a.roll) - parseRollNum(b.roll);
        if (diff !== 0) return diff;
        return String(a.roll ?? '').localeCompare(String(b.roll ?? ''), undefined, { numeric: true });
    });

    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        if (templateId === 'premium') {
            await new Promise<void>((resolve) => {
                root.render(
                    <div id="pdf-wrapper">
                        <PremiumResultSheetTemplate 
                            exam={examToUse} 
                            subjects={subjects} 
                            students={calculatedStudents} 
                            marksData={marksData} 
                            madrasah={preparedMadrasah} 
                            lang={lang} 
                        />
                    </div>
                );
                setTimeout(resolve, 400);
            });
            await waitForElementReady(container, 450);
            onProgress?.(35);

            const wrapper = container.querySelector('#pdf-wrapper');
            const premiumFileName = `Premium_Result_${(exam.exam_name || 'Class').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}.pdf`;

            // Try server-side generation first
            if (wrapper) {
                try {
                    const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, premiumFileName, 'portrait');
                    const serverSuccess = await downloadServerPdf({
                        html: fullHtml,
                        format: 'a4',
                        orientation: 'portrait',
                        entity_type: 'class_result',
                        entity_id: `${exam?.id || 'class_result'}_premium`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                        filename: premiumFileName,
                        is_published: exam?.is_published
                    });
                    if (serverSuccess) {
                        onProgress?.(100);
                        return;
                    }
                } catch (serverErr) {
                    console.warn('Server PDF generation failed for premium class result, falling back to client:', serverErr);
                }
            }

            const doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();

            if (wrapper) {
                const pageElements = Array.from(wrapper.querySelectorAll('.pdf-page-container')) as HTMLElement[];
                const pagesToRender = pageElements.length > 0 ? pageElements : (Array.from(wrapper.children).filter(el => el.tagName !== 'STYLE') as HTMLElement[]);

                for (let i = 0; i < pagesToRender.length; i++) {
                    const captureOpts = {
                        pixelRatio: 2.2,
                        quality: 0.96,
                        backgroundColor: '#ffffff',
                        width: 794,
                        height: 1123,
                        skipFonts: true,
                        fontEmbedCSS: solaimanLipiFontEmbedCSS,
                        imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
                        style: {
                            boxShadow: 'none',
                            transform: 'scale(1)',
                            transformOrigin: 'top left',
                        },
                    };
                    let imgData: string;
                    try {
                        imgData = await toJpeg(pagesToRender[i], captureOpts);
                    } catch (jpegErr) {
                        console.warn('Premium class result toJpeg failed, falling back to toPng:', jpegErr);
                        imgData = await toPng(pagesToRender[i], { ...captureOpts, pixelRatio: 1.8 });
                    }
                    if (i > 0) doc.addPage();
                    addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                    onProgress?.(35 + Math.floor(((i + 1) / pagesToRender.length) * 60));
                }
            }

            onProgress?.(98);
            await saveJsPdf(doc, premiumFileName);
            onProgress?.(100);
            return;
        }

        // Classic template handles its own multi-page support
        await new Promise<void>((resolve) => {
            root.render(
                <div id="pdf-wrapper">
                    <ClassResultTemplate exam={examToUse} subjects={subjects} students={calculatedStudents} marksData={marksData} madrasah={preparedMadrasah} lang={lang} />
                </div>
            );
            setTimeout(resolve, 350);
        });
        await waitForElementReady(container, 400);
        onProgress?.(35);

        const classicFileName = `Class_Result_${(exam.exam_name || 'Class').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}.pdf`;
        const wrapper = container.querySelector('#pdf-wrapper');

        // Try server-side generation first
        if (wrapper) {
            try {
                const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, classicFileName, 'landscape');
                const serverSuccess = await downloadServerPdf({
                    html: fullHtml,
                    format: 'a4',
                    orientation: 'landscape',
                    entity_type: 'class_result',
                    entity_id: `${exam?.id || 'class_result'}_classic`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                    filename: classicFileName,
                    is_published: exam?.is_published
                });
                if (serverSuccess) {
                    onProgress?.(100);
                    return;
                }
            } catch (serverErr) {
                console.warn('Server PDF generation failed for classic class result, falling back to client:', serverErr);
            }
        }

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        
        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children).filter(el => el.tagName !== 'STYLE');
            for (let i = 0; i < pages.length; i++) {
                const captureOpts = {
                    pixelRatio: 1.8,
                    quality: 0.92,
                    backgroundColor: '#ffffff',
                    width: 1123,
                    height: 794,
                    skipFonts: true,
                    fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
                    style: {
                        boxShadow: 'none',
                        transform: 'scale(1)',
                        transformOrigin: 'top left',
                    },
                };
                let imgData: string;
                try {
                    imgData = await toJpeg(pages[i] as HTMLElement, captureOpts);
                } catch (jpegErr) {
                    console.warn('Classic class result toJpeg failed, falling back to toPng:', jpegErr);
                    imgData = await toPng(pages[i] as HTMLElement, { ...captureOpts, pixelRatio: 1.5 });
                }
                if (i > 0) doc.addPage();
                addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                onProgress?.(35 + Math.floor(((i + 1) / pages.length) * 60));
            }
        }
        
        onProgress?.(98);
        await saveJsPdf(doc, classicFileName);
        onProgress?.(100);
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- CLASS FEE REPORT GENERATOR ---
export const generateClassFeeReportPDF = async (
    className: string,
    month: string,
    students: any[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(5);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    // Chunk students for multi-page support
    const STUDENTS_PER_PAGE = 19; 
    const chunks = [];
    for (let i = 0; i < students.length; i += STUDENTS_PER_PAGE) {
        chunks.push(students.slice(i, i + STUDENTS_PER_PAGE));
    }

    // Calculate grand totals for the entire set
    const grandTotals = {
        totalPayable: students.reduce((sum, s) => sum + (Number(s.total_payable) || 0), 0),
        totalPaid: students.reduce((sum, s) => sum + (Number(s.total_paid) || 0), 0),
        totalDue: students.reduce((sum, s) => sum + (Number(s.balance_due) || 0), 0),
    };
    onProgress?.(15);

    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                {chunks.map((chunk, idx) => (
                    <div key={idx} className="pdf-page-break">
                        <ClassFeeReportTemplate 
                          className={className} 
                          month={month} 
                          students={chunk} 
                          madrasah={madrasah} 
                          lang={lang} 
                          allTotals={grandTotals}
                          startIndex={idx * STUDENTS_PER_PAGE}
                        />
                    </div>
                ))}
            </div>
        );
        setTimeout(resolve, 800);
    });
    onProgress?.(30);

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    const wrapper = container.querySelector('#pdf-wrapper');
    if (wrapper && wrapper.children.length > 0) {
        const pages = Array.from(wrapper.children);
        for (let i = 0; i < pages.length; i++) {
            const imgData = await toJpeg(pages[i] as HTMLElement, {
                pixelRatio: 1.5,
        quality: 0.8,
                backgroundColor: '#ffffff',
                width: 794,
                height: 1123,
            });
            if (i > 0) doc.addPage();
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
            onProgress?.(30 + Math.floor(((i + 1) / pages.length) * 65));
        }
    }
    
    onProgress?.(98);
    root.unmount();
    document.body.removeChild(container);
    
    await saveJsPdf(doc, `Fee-Report-${className}-${month}.pdf`);
    onProgress?.(100);
};

// --- INDIVIDUAL FEE RECEIPT GENERATOR ---
export const generateFeeReceiptPDF = async (
    student: any,
    month: string,
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    isPrintMode: boolean = false,
    receiptTitle?: string,
    voucherNo?: string | null
) => {
    return generateFeeReceiptPDF_Universal(student, month, madrasah, lang, onProgress, isPrintMode, receiptTitle, voucherNo);
};

export const generateFeeReceiptPDF_Universal = async (
    student: any,
    month: string,
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    isPrintMode: boolean = false,
    receiptTitle?: string,
    voucherNo?: string | null
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const resolvedVoucherNo = String(voucherNo || student?.voucher_no || '').trim();
    const receiptId = resolvedVoucherNo ? `#${resolvedVoucherNo}` : `#REC-${Date.now().toString().slice(-6)}`;

    // Paper size from config
    const paperSize = (preparedMadrasah?.config_json as any)?.features?.printer_paper_size || 'A4';
    const isThermalPrint = isPrintMode && (paperSize === '58mm' || paperSize === '80mm');

    // Convert strict YYYY-MM string to month name (and format YYYY-MM-DD dates cleanly without breaking hyphenated labels like "One-Time Fee")
    let displayMonth = month;
    const trimmedMonth = (month || '').trim();
    if (/^\d{4}-\d{2}$/.test(trimmedMonth)) {
        const [year, monthNum] = trimmedMonth.split('-');
        const monthIndex = parseInt(monthNum, 10) - 1;
        const monthNamesBn = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
        const monthNamesEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

        if (monthIndex >= 0 && monthIndex < 12) {
            if (lang === 'bn') {
                displayMonth = `${monthNamesBn[monthIndex]}, ${year.replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[parseInt(d, 10)])}`;
            } else {
                displayMonth = `${monthNamesEn[monthIndex]}, ${year}`;
            }
        }
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedMonth)) {
        const dt = new Date(`${trimmedMonth}T00:00:00`);
        if (!isNaN(dt.getTime())) {
            displayMonth = dt.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
            });
        }
    }

    const resolvedReceiptTitle = receiptTitle || student?.receipt_title;
    const safeStudentFile = String(student?.student_name || 'Student').replace(/[\/\\:*?"<>|]/g, '-').trim();
    const safeMonthFile = String(month || 'Receipt').replace(/[\/\\:*?"<>|]/g, '-').trim();
    const receiptFileName = `Receipt-${safeStudentFile}-${safeMonthFile}.pdf`;

    const widthPx = isThermalPrint ? (paperSize === '58mm' ? 219 : 302) : 794;
    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = `${widthPx}px`;
    container.style.background = '#ffffff';
    container.style.zIndex = '-1';
    document.body.appendChild(container);
    const root = createRoot(container);

    const captureReceiptElement = async (
        el: HTMLElement,
        targetWidth: number,
        targetHeight: number,
        pixelRatio: number
    ): Promise<string> => {
        const captureOpts = {
            pixelRatio,
            backgroundColor: '#ffffff',
            width: targetWidth,
            height: targetHeight,
            skipFonts: true,
            fontEmbedCSS: solaimanLipiFontEmbedCSS,
            imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
            style: {
                boxShadow: 'none',
                transform: 'scale(1)',
                transformOrigin: 'top left',
            },
        };
        try {
            return await toPng(el, captureOpts);
        } catch (pngErr) {
            console.warn('Receipt toPng failed, falling back to toJpeg:', pngErr);
            return await toJpeg(el, {
                ...captureOpts,
                pixelRatio: Math.min(pixelRatio, 2),
                quality: 0.94,
            });
        }
    };

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="fee-receipt-wrapper" style={{ width: `${widthPx}px`, background: '#ffffff' }}>
                    {isThermalPrint ? (
                        <ThermalFeeReceiptTemplate
                            student={student}
                            month={displayMonth}
                            madrasah={preparedMadrasah}
                            lang={lang}
                            receiptId={receiptId}
                            receiptTitle={resolvedReceiptTitle}
                            voucherNo={resolvedVoucherNo || undefined}
                            paperSize={paperSize === '80mm' ? '80mm' : '58mm'}
                        />
                    ) : (
                        <FeeReceiptTemplate
                            student={student}
                            month={displayMonth}
                            madrasah={preparedMadrasah}
                            lang={lang}
                            receiptId={receiptId}
                            receiptTitle={resolvedReceiptTitle}
                            voucherNo={resolvedVoucherNo || undefined}
                        />
                    )}
                </div>
            );
            setTimeout(resolve, 300);
        });
        await waitForElementReady(container, 350);
        onProgress?.(40);

        const wrapper = container.querySelector('#fee-receipt-wrapper') as HTMLElement | null;
        let receiptEl = (wrapper?.firstElementChild || container.firstElementChild) as HTMLElement | null;
        if (!receiptEl) {
            throw new Error('Fee receipt template element not found.');
        }

        // If stacked dual-copy exceeds A4 height (e.g. many admission fee items), switch to 1 copy per page cleanly
        const needsSeparatePages = !isThermalPrint && receiptEl.scrollHeight > 1130;
        if (needsSeparatePages) {
            await new Promise<void>((resolve) => {
                root.render(
                    <div id="fee-receipt-wrapper" style={{ width: '794px', background: '#ffffff' }}>
                        <div className="receipt-pdf-page" style={{ pageBreakAfter: 'always', breakAfter: 'page' }}>
                            <FeeReceiptTemplate
                                student={student}
                                month={displayMonth}
                                madrasah={preparedMadrasah}
                                lang={lang}
                                receiptId={receiptId}
                                receiptTitle={resolvedReceiptTitle}
                                voucherNo={resolvedVoucherNo || undefined}
                                singleCopyMode="office"
                            />
                        </div>
                        <div className="receipt-pdf-page">
                            <FeeReceiptTemplate
                                student={student}
                                month={displayMonth}
                                madrasah={preparedMadrasah}
                                lang={lang}
                                receiptId={receiptId}
                                receiptTitle={resolvedReceiptTitle}
                                voucherNo={resolvedVoucherNo || undefined}
                                singleCopyMode="student"
                            />
                        </div>
                    </div>
                );
                setTimeout(resolve, 250);
            });
            await waitForElementReady(container, 300);
        }

        // Server-side vector PDF for downloads (uses data_hash caching under fee_receipt_v2)
        if (!isPrintMode && !isThermalPrint) {
            const activeWrapper = container.querySelector('#fee-receipt-wrapper');
            if (activeWrapper) {
                try {
                    const safeEntityId = `rcpt_${(resolvedVoucherNo || student?.student_id || student?.id || 'entry')}_${safeMonthFile}`
                        .replace(/[^a-zA-Z0-9_-]/g, '_')
                        .slice(0, 80);
                    const fullHtml = wrapHtmlForPdf(activeWrapper.innerHTML, receiptFileName, 'portrait');
                    const serverSuccess = await downloadServerPdf({
                        html: fullHtml,
                        format: 'a4',
                        orientation: 'portrait',
                        entity_type: 'fee_receipt_v2',
                        entity_id: safeEntityId,
                        filename: receiptFileName
                    });
                    if (serverSuccess) {
                        onProgress?.(100);
                        return;
                    }
                } catch (serverErr) {
                    console.warn('Server fee receipt PDF failed, using client fallback:', serverErr);
                }
            }
        }

        let doc: jsPDF;
        let imgData = '';

        if (isThermalPrint) {
            const widthMm = paperSize === '58mm' ? 58 : 80;
            const heightPx = Math.max(120, Math.ceil(receiptEl.scrollHeight || receiptEl.offsetHeight || 200));
            const heightMm = (heightPx * widthMm) / widthPx;

            imgData = await captureReceiptElement(receiptEl, widthPx, heightPx, 3);
            doc = new jsPDF({
                orientation: 'p',
                unit: 'mm',
                format: [widthMm, heightMm],
                putOnlyUsedFonts: true
            });
            addCapturedImageToPdf(doc, imgData, 0, 0, widthMm, heightMm);
        } else if (needsSeparatePages) {
            const activeWrapper = container.querySelector('#fee-receipt-wrapper');
            const pageNodes = activeWrapper
                ? (Array.from(activeWrapper.querySelectorAll('.receipt-pdf-page')) as HTMLElement[])
                : [];
            doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();

            for (let i = 0; i < pageNodes.length; i++) {
                const pageNode = pageNodes[i];
                const nodeHeight = Math.max(580, Math.ceil(pageNode.scrollHeight || 580));
                const pageImg = await captureReceiptElement(pageNode, 794, nodeHeight, 2.2);
                if (i === 0) imgData = pageImg;
                if (i > 0) doc.addPage();
                const naturalHeightMm = (nodeHeight * pageWidth) / 794;
                const drawScale = naturalHeightMm > pageHeight ? pageHeight / naturalHeightMm : 1;
                const drawWidth = pageWidth * drawScale;
                const drawHeight = naturalHeightMm * drawScale;
                const offsetX = (pageWidth - drawWidth) / 2;
                addCapturedImageToPdf(doc, pageImg, offsetX, 0, drawWidth, drawHeight);
            }
        } else {
            const activeWrapper = container.querySelector('#fee-receipt-wrapper');
            receiptEl = (activeWrapper?.firstElementChild || container.firstElementChild) as HTMLElement;
            const naturalHeight = Math.max(1123, Math.ceil(receiptEl.scrollHeight || 1123));
            imgData = await captureReceiptElement(receiptEl, 794, naturalHeight, 2.5);

            doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const naturalHeightMm = (naturalHeight * pageWidth) / 794;
            const drawScale = naturalHeightMm > pageHeight ? pageHeight / naturalHeightMm : 1;
            const drawWidth = pageWidth * drawScale;
            const drawHeight = naturalHeightMm * drawScale;
            const offsetX = (pageWidth - drawWidth) / 2;
            addCapturedImageToPdf(doc, imgData, offsetX, 0, drawWidth, drawHeight);
        }

        onProgress?.(80);

        if (isPrintMode) {
            onProgress?.(90);

            // Android Native Bridge Detection
            const deenoraPrint = (window as any).DeenoraPrint;
            if (deenoraPrint && typeof deenoraPrint.printPdf === 'function') {
                const pdfBase64 = doc.output('datauristring').split(',')[1];
                try {
                    deenoraPrint.printPdf(pdfBase64, receiptFileName);
                } catch (e) {
                    console.error("Native print failed", e);
                }
            } else {
                // Standard Web Print Fallback directly using the main window
                const printWrapper = document.createElement('div');
                printWrapper.className = 'fee-receipt-native-print';

                const printImg = document.createElement('img');
                printImg.src = imgData;
                printImg.style.width = '100%';
                if (paperSize === '58mm') {
                    printImg.style.maxWidth = '58mm';
                } else if (paperSize === '80mm') {
                    printImg.style.maxWidth = '80mm';
                } else {
                    printImg.style.maxWidth = '210mm';
                }
                printImg.style.height = 'auto';
                printImg.style.margin = '0 auto';
                printImg.style.display = 'block';
                printWrapper.appendChild(printImg);

                const style = document.createElement('style');
                style.innerHTML = `
                    @media print {
                        body > *:not(.fee-receipt-native-print) {
                            display: none !important;
                        }
                        html, body {
                            background: white !important;
                            margin: 0 !important;
                            padding: 0 !important;
                            height: auto !important;
                        }
                        .fee-receipt-native-print {
                            display: block !important;
                            width: 100% !important;
                            margin: 0 !important;
                            padding: 0 !important;
                            position: static !important;
                        }
                        @page {
                            margin: ${paperSize === '58mm' || paperSize === '80mm' ? '0' : '0.5cm'};
                            ${paperSize === '58mm' ? 'size: 58mm auto;' : paperSize === '80mm' ? 'size: 80mm auto;' : 'size: portrait;'}
                        }
                    }
                `;

                document.body.appendChild(printWrapper);
                document.head.appendChild(style);

                await new Promise(r => setTimeout(r, 200));
                window.print();

                setTimeout(() => {
                    if (document.body.contains(printWrapper)) {
                        document.body.removeChild(printWrapper);
                    }
                    if (document.head.contains(style)) {
                        document.head.removeChild(style);
                    }
                }, 1000);
            }
        } else {
            await saveJsPdf(doc, receiptFileName);
        }

        onProgress?.(95);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (container.parentNode) {
            document.body.removeChild(container);
        }
        onProgress?.(100);
    }
};

// --- INCOME / EXPENSE VOUCHER PDF GENERATOR ---
export const generateVoucherPDF_Universal = async (
    madrasah: any,
    entry: VoucherEntryInput,
    voucherNo?: string | null,
    lang: 'bn' | 'en' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const resolvedVoucher = (voucherNo || '').trim() || (entry?.id ? entry.id.slice(0, 8).toUpperCase() : 'VOUCHER');
    const safeVoucherFile = resolvedVoucher.replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
    const safeDateFile = (entry?.transaction_date || new Date().toISOString().split('T')[0]).replace(/[^0-9-]/g, '');
    const voucherFileName = `Voucher_${safeVoucherFile}_${safeDateFile}.pdf`;

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.background = '#ffffff';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="voucher-pdf-wrapper">
                    <VoucherTemplate
                        madrasah={preparedMadrasah}
                        entry={entry}
                        voucherNo={resolvedVoucher}
                        lang={lang}
                    />
                </div>
            );
            setTimeout(resolve, 400);
        });
        await waitForElementReady(container, 350);
        onProgress?.(35);

        const wrapper = container.querySelector('#voucher-pdf-wrapper');
        if (wrapper) {
            try {
                const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, voucherFileName, 'portrait');
                const serverSuccess = await downloadServerPdf({
                    html: fullHtml,
                    format: 'a4',
                    orientation: 'portrait',
                    entity_type: 'accounting_voucher',
                    entity_id: `voucher_${(entry?.id || 'entry').replace(/[^a-zA-Z0-9_-]/g, '_')}`,
                    filename: voucherFileName
                });
                if (serverSuccess) {
                    onProgress?.(100);
                    return;
                }
            } catch (serverErr) {
                console.warn('Server voucher PDF failed, using client fallback:', serverErr);
            }
        }

        const voucherEl = (wrapper?.firstElementChild || container.firstElementChild) as HTMLElement;
        if (!voucherEl) {
            throw new Error('Voucher template element not found.');
        }

        const naturalHeight = Math.max(580, voucherEl.scrollHeight || 580);
        let imgData: string;
        let imageFormat: 'PNG' | 'JPEG' = 'PNG';
        try {
            imgData = await toPng(voucherEl, {
                pixelRatio: 2.5,
                backgroundColor: '#ffffff',
                width: 794,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
        } catch {
            imageFormat = 'JPEG';
            imgData = await toJpeg(voucherEl, {
                pixelRatio: 2,
                quality: 0.94,
                backgroundColor: '#ffffff',
                width: 794,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
        }

        onProgress?.(80);
        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const drawHeight = Math.min(pageHeight, (naturalHeight * pageWidth) / 794);
        doc.addImage(imgData, imageFormat, 0, 0, pageWidth, drawHeight, undefined, 'FAST');

        await saveJsPdf(doc, voucherFileName);
        onProgress?.(100);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- DAILY CASH-CLOSING REPORT PDF GENERATOR ---
export const generateDailyClosingPDF_Universal = async (
    madrasah: any,
    summaryData: DailyClosingSummaryData,
    lang: 'bn' | 'en' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const safeDateFile = (summaryData?.date || new Date().toISOString().split('T')[0]).replace(/[^0-9-]/g, '');
    const closingFileName = `Daily_Cash_Closing_${safeDateFile}.pdf`;

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.background = '#ffffff';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="daily-closing-pdf-wrapper">
                    <DailyClosingTemplate
                        madrasah={preparedMadrasah}
                        data={summaryData}
                        lang={lang}
                    />
                </div>
            );
            setTimeout(resolve, 400);
        });
        await waitForElementReady(container, 350);
        onProgress?.(35);

        const wrapper = container.querySelector('#daily-closing-pdf-wrapper');
        if (wrapper) {
            try {
                const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, closingFileName, 'portrait');
                const serverSuccess = await downloadServerPdf({
                    html: fullHtml,
                    format: 'a4',
                    orientation: 'portrait',
                    entity_type: 'daily_cash_closing',
                    entity_id: `daily_closing_${(madrasah?.id || 'inst').replace(/[^a-zA-Z0-9_-]/g, '_')}_${safeDateFile}`,
                    filename: closingFileName,
                });
                if (serverSuccess) {
                    onProgress?.(100);
                    return;
                }
            } catch (serverErr) {
                console.warn('Server daily closing PDF failed, using client fallback:', serverErr);
            }
        }

        const closingEl = (wrapper?.firstElementChild || container.firstElementChild) as HTMLElement;
        if (!closingEl) {
            throw new Error('Daily closing template element not found.');
        }

        const naturalHeight = Math.max(1080, closingEl.scrollHeight || 1080);
        let imgData: string;
        let imageFormat: 'PNG' | 'JPEG' = 'PNG';
        try {
            imgData = await toPng(closingEl, {
                pixelRatio: 2.5,
                backgroundColor: '#ffffff',
                width: 794,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
        } catch {
            imageFormat = 'JPEG';
            imgData = await toJpeg(closingEl, {
                pixelRatio: 2,
                quality: 0.94,
                backgroundColor: '#ffffff',
                width: 794,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
        }

        onProgress?.(80);
        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const imgHeightMm = (naturalHeight * pageWidth) / 794;

        if (imgHeightMm <= pageHeight) {
            doc.addImage(imgData, imageFormat, 0, 0, pageWidth, imgHeightMm, undefined, 'FAST');
        } else {
            // Fit proportionally onto a single A4 page when slightly taller
            const scale = pageHeight / imgHeightMm;
            const fitWidth = pageWidth * scale;
            const offsetX = (pageWidth - fitWidth) / 2;
            doc.addImage(imgData, imageFormat, offsetX, 0, fitWidth, pageHeight, undefined, 'FAST');
        }

        await saveJsPdf(doc, closingFileName);
        onProgress?.(100);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- FINAL RESULT GENERATOR ---
export const generateFinalResultPDF = async (
    title: string,
    className: string,
    subjects: string[],
    students: any[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    includeBreakdown: boolean = false,
    classId?: string
) => {
    onProgress?.(5);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        // Final result template handles its own multi-page support
        await new Promise<void>((resolve) => {
            root.render(
                <div id="pdf-wrapper">
                    <FinalResultTemplate title={title} className={className} subjects={subjects} students={students} madrasah={preparedMadrasah} lang={lang} includeBreakdown={includeBreakdown} classId={classId} />
                </div>
            );
            setTimeout(resolve, 350);
        });
        await waitForElementReady(container, 400);
        onProgress?.(25);

        const finalResultFileName = `${(title || 'Result').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}_${className.replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}.pdf`;
        const wrapper = container.querySelector('#pdf-wrapper');

        // Try server-side generation first with SolaimanLipi font
        if (wrapper) {
            try {
                const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, finalResultFileName, 'landscape');
                const serverSuccess = await downloadServerPdf({
                    html: fullHtml,
                    format: 'a4',
                    orientation: 'landscape',
                    entity_type: 'final_result',
                    entity_id: `${(title || 'result')}_${className}_final_result`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                    filename: finalResultFileName
                });
                if (serverSuccess) {
                    onProgress?.(100);
                    return;
                }
            } catch (serverErr) {
                console.warn('Server PDF generation failed for final result, falling back to client:', serverErr);
            }
        }

        const doc = new jsPDF('l', 'mm', 'a4'); // Landscape
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        
        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children).filter(el => el.tagName !== 'STYLE');
            for (let i = 0; i < pages.length; i++) {
                const captureOpts = {
                    pixelRatio: 1.8,
                    quality: 0.92,
                    backgroundColor: '#ffffff',
                    width: 1123,
                    height: 794,
                    skipFonts: true,
                    fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
                    style: {
                        boxShadow: 'none',
                        transform: 'scale(1)',
                        transformOrigin: 'top left',
                    },
                };
                let imgData: string;
                try {
                    imgData = await toJpeg(pages[i] as HTMLElement, captureOpts);
                } catch (jpegErr) {
                    console.warn('Final result toJpeg failed, falling back to toPng:', jpegErr);
                    imgData = await toPng(pages[i] as HTMLElement, { ...captureOpts, pixelRatio: 1.5 });
                }
                if (i > 0) doc.addPage();
                addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
            }
        }
        
        onProgress?.(98);
        await saveJsPdf(doc, finalResultFileName);
        onProgress?.(100);
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

const buildFinalMarksheetRows = (
    student: any,
    subjects: string[],
    fallbackHighestMap?: Record<string, string>,
    isBefaq = false
) => {
    const cleanNum = (n: number) => {
        const rounded = Math.round(n * 10) / 10;
        return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    };

    return subjects.map(sub => {
        const detail = student?.subjectDetails?.[sub];
        const rawObtained = detail?.marks_obtained ?? student?.marks?.[sub];
        const hasMark = rawObtained !== undefined && rawObtained !== null && String(rawObtained).trim() !== '';
        const val = hasMark ? (parseFloat(String(rawObtained)) || 0) : 0;

        const fullMarks = Number(detail?.full_marks) > 0 ? Number(detail.full_marks) : 100;
        const passMarks =
            detail?.pass_marks !== undefined && detail?.pass_marks !== null && !Number.isNaN(Number(detail.pass_marks))
                ? Number(detail.pass_marks)
                : Math.round(fullMarks * (isBefaq ? 0.35 : 0.33));

        const pct = fullMarks > 0 ? (val / fullMarks) * 100 : 0;
        const failed = hasMark ? val < passMarks : false;

        let grade = detail?.grade;
        let gp = detail?.grade_point;

        if (!grade || gp === undefined || gp === null || gp === '') {
            if (!hasMark) {
                grade = '-';
                gp = '-';
            } else if (isBefaq) {
                if (pct >= 80) grade = 'মুমতায';
                else if (pct >= 65) grade = 'জায়্যিদ জিদ্দান';
                else if (pct >= 50) grade = 'জায়্যিদ';
                else if (pct >= 35) grade = 'মাকবুল';
                else grade = 'রাসিব';
                gp = `${cleanNum(pct)}%`;
            } else {
                const subRes = getSubjectGradeAndPoint(pct, !failed);
                grade = subRes.grade;
                gp = subRes.gpa;
            }
        }

        const highest =
            detail?.class_highest !== undefined && detail?.class_highest !== null && String(detail.class_highest).trim() !== ''
                ? detail.class_highest
                : (fallbackHighestMap?.[sub] ?? '-');

        return {
            id: `final_sub_${sub}`,
            pair_with_id: null,
            subject_name: sub,
            full_marks: Math.round(fullMarks * 10) / 10,
            pass_marks: Math.round(passMarks * 10) / 10,
            marks_obtained: hasMark ? cleanNum(val) : '',
            cq_marks: detail?.cq_marks ?? null,
            mcq_marks: detail?.mcq_marks ?? null,
            practical_marks: detail?.practical_marks ?? null,
            ct_marks: detail?.ct_marks ?? null,
            ct_full_marks: detail?.ct_full_marks ?? 0,
            cq_pass_marks: detail?.cq_pass_marks ?? null,
            mcq_pass_marks: detail?.mcq_pass_marks ?? null,
            practical_pass_marks: detail?.practical_pass_marks ?? null,
            ct_pass_marks: detail?.ct_pass_marks ?? 0,
            cq_failed: Boolean(detail?.cq_failed),
            mcq_failed: Boolean(detail?.mcq_failed),
            practical_failed: Boolean(detail?.practical_failed),
            ct_failed: Boolean(detail?.ct_failed),
            grade,
            grade_point: gp,
            is_optional: Boolean(detail?.is_optional),
            class_highest: highest
        };
    });
};

export interface FinalMarksheetOptions {
    classId?: string;
    className?: string;
    academicYear?: string;
    isBefaq?: boolean;
    resultEngine?: string;
    includeTermBreakdown?: boolean;
}

const hasStudentTermBreakdown = (student: any): boolean => {
    const tb = student?.termBreakdown;
    if (!tb || typeof tb !== 'object') return false;
    return Object.values(tb).some((entries) => Array.isArray(entries) && entries.length > 0);
};

// --- FINAL INDIVIDUAL MARKSHEET GENERATOR ---
export const generateFinalIndividualResultPDF = async (
    student: any,
    title: string,
    subjects: string[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    options?: FinalMarksheetOptions
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;
    const preparedStudent = await prepareMarksheetStudent(student, includePhoto);
    onProgress?.(25);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '794px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        const resolvedClassId = options?.classId || student.class_id;
        const resolvedFinalEngine = resolveResultEngine(
            {
                class_id: resolvedClassId,
                result_engine: options?.resultEngine,
                is_befaq: options?.isBefaq
            },
            preparedMadrasah,
            resolvedClassId
        );
        const classEngine = resolvedFinalEngine.effectiveEngine;
        const isBefaq = resolvedFinalEngine.isBefaq;

        const exam = {
            exam_name: title,
            class_id: resolvedClassId,
            academic_year: options?.academicYear || student.academic_year || '',
            result_engine: classEngine,
            is_befaq: isBefaq,
            is_final_result: true
        };

        const marks = buildFinalMarksheetRows(student, subjects, undefined, isBefaq);
        const resolvedClassName =
            options?.className ||
            preparedStudent?.classes?.class_name ||
            preparedStudent?.class_name ||
            '';

        const studentWithFinalData = {
            ...preparedStudent,
            classes: resolvedClassName
                ? { ...(preparedStudent.classes || {}), class_name: resolvedClassName }
                : preparedStudent.classes,
            class_name: resolvedClassName || preparedStudent.class_name,
            academic_year: options?.academicYear || preparedStudent.academic_year,
            gpa: student.gpa,
            grade: student.grade,
            merit_position: student.rank,
            explicit_total_obtained: student.total,
            explicit_total_full: student.total_full_marks
        };

        const useDetailedTemplate =
            (options?.includeTermBreakdown ?? true) && hasStudentTermBreakdown(studentWithFinalData);

        await new Promise<void>((resolve) => {
            root.render(
                useDetailedTemplate ? (
                    <DetailedFinalMarksheetTemplate
                        student={studentWithFinalData}
                        exam={exam}
                        marks={marks}
                        madrasah={preparedMadrasah}
                        lang={lang}
                    />
                ) : (
                    <ResultSheetTemplate
                        student={studentWithFinalData}
                        exam={exam}
                        marks={marks}
                        madrasah={preparedMadrasah}
                        lang={lang}
                    />
                )
            );
            setTimeout(resolve, 150);
        });
        await waitForElementReady(container, 450);
        onProgress?.(55);

        const targetEl = (container.querySelector('.pdf-page-container') || container.firstElementChild) as HTMLElement;
        const finalMarksheetFileName = `MarkSheet_${(student.student_name || 'Student').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}.pdf`;

        const imgData = await captureMarksheetPage(targetEl, 'png', 2.5);

        onProgress?.(85);
        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);

        onProgress?.(98);
        await saveJsPdf(doc, finalMarksheetFileName);
        onProgress?.(100);
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- FINAL MASS MARKSHEETS GENERATOR ---
export const generateFinalMassMarksheetsPDF = async (
    students: any[],
    title: string,
    subjects: string[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    layoutMode: 'a4_one' | 'a4_two' = 'a4_one',
    options?: FinalMarksheetOptions
) => {
    onProgress?.(5);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;

    const preparedStudentsList: any[] = [];
    const BATCH_SIZE = 6;
    for (let i = 0; i < students.length; i += BATCH_SIZE) {
        const chunk = students.slice(i, i + BATCH_SIZE);
        const resolvedChunk = await Promise.all(
            chunk.map(async (student) => await prepareMarksheetStudent(student, includePhoto))
        );
        preparedStudentsList.push(...resolvedChunk);
    }
    onProgress?.(15);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '794px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        const resolvedClassId = options?.classId || students[0]?.class_id;
        const resolvedFinalEngine = resolveResultEngine(
            {
                class_id: resolvedClassId,
                result_engine: options?.resultEngine,
                is_befaq: options?.isBefaq
            },
            preparedMadrasah,
            resolvedClassId
        );
        const classEngine = resolvedFinalEngine.effectiveEngine;
        const isBefaq = resolvedFinalEngine.isBefaq;

        const exam = {
            exam_name: title,
            class_id: resolvedClassId,
            academic_year: options?.academicYear || students[0]?.academic_year || '',
            result_engine: classEngine,
            is_befaq: isBefaq,
            is_final_result: true
        };

        // Fallback class highest per subject across all students in this batch
        const fallbackHighestMap: Record<string, string> = {};
        subjects.forEach(sub => {
            let maxVal = -1;
            preparedStudentsList.forEach(std => {
                const raw = std?.subjectDetails?.[sub]?.marks_obtained ?? std?.marks?.[sub];
                if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
                    const num = parseFloat(String(raw));
                    if (!Number.isNaN(num) && num > maxVal) maxVal = num;
                }
            });
            if (maxVal >= 0) {
                const rounded = Math.round(maxVal * 10) / 10;
                fallbackHighestMap[sub] = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
            }
        });

        const preppedStudents = preparedStudentsList.map(student => {
            const marks = buildFinalMarksheetRows(student, subjects, fallbackHighestMap, isBefaq);
            const resolvedClassName =
                options?.className ||
                student?.classes?.class_name ||
                student?.class_name ||
                '';

            const studentWithFinalData = {
                ...student,
                classes: resolvedClassName
                    ? { ...(student.classes || {}), class_name: resolvedClassName }
                    : student.classes,
                class_name: resolvedClassName || student.class_name,
                academic_year: options?.academicYear || student.academic_year,
                gpa: student.gpa,
                grade: student.grade,
                merit_position: student.rank,
                explicit_total_obtained: student.total,
                explicit_total_full: student.total_full_marks
            };

            return { studentWithFinalData, marks };
        });

        const wantDetailed = options?.includeTermBreakdown ?? true;
        const effectiveLayoutMode: 'a4_one' | 'a4_two' = layoutMode;

        await new Promise<void>((resolve) => {
            root.render(
                <div id="pdf-wrapper">
                    {preppedStudents.map((item, idx) => {
                        const useDetailed =
                            wantDetailed && hasStudentTermBreakdown(item.studentWithFinalData);
                        return (
                            <div key={idx} className="pdf-page-container">
                                {useDetailed ? (
                                    <DetailedFinalMarksheetTemplate
                                        student={item.studentWithFinalData}
                                        exam={exam}
                                        marks={item.marks}
                                        madrasah={preparedMadrasah}
                                        lang={lang}
                                    />
                                ) : (
                                    <ResultSheetTemplate
                                        student={item.studentWithFinalData}
                                        exam={exam}
                                        marks={item.marks}
                                        madrasah={preparedMadrasah}
                                        lang={lang}
                                    />
                                )}
                            </div>
                        );
                    })}
                </div>
            );
            setTimeout(resolve, 250);
        });
        await waitForElementReady(container, 500);
        onProgress?.(25);

        const wrapper = container.querySelector('#pdf-wrapper');
        const massFileName = `All_Final_Marksheets_${title.replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}.pdf`;
        const preferFmt: 'png' | 'jpeg' = preppedStudents.length > 15 ? 'jpeg' : 'png';
        const ratio = preppedStudents.length > 25 ? 1.8 : 2.2;

        if (effectiveLayoutMode === 'a4_two') {
            const doc = new jsPDF('l', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();

            if (wrapper && wrapper.children.length > 0) {
                const pages = Array.from(wrapper.children);
                for (let i = 0; i < pages.length; i++) {
                    const pageElement = (pages[i].querySelector('.print-container') || pages[i]) as HTMLElement;
                    const imgData = await captureMarksheetPage(pageElement, preferFmt, ratio);

                    const isLeft = (i % 2 === 0);
                    if (i > 0 && isLeft) doc.addPage('a4', 'l');
                    const hw = pageWidth / 2;
                    addCapturedImageToPdf(doc, imgData, isLeft ? 0 : hw, 0, hw, pageHeight);
                    onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
                }
            }
            onProgress?.(98);
            await saveJsPdf(doc, massFileName);
            onProgress?.(100);
            return;
        }

        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children);
            for (let i = 0; i < pages.length; i++) {
                const pageElement = (pages[i].querySelector('.print-container') || pages[i]) as HTMLElement;
                const imgData = await captureMarksheetPage(pageElement, preferFmt, ratio);

                if (i > 0) doc.addPage('a4', 'p');
                addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
            }
        }

        onProgress?.(98);
        await saveJsPdf(doc, massFileName);
        onProgress?.(100);
    } catch (err) {
        console.error("Error in generateFinalMassMarksheetsPDF:", err);
        throw err;
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- COMPOSITE PROGRESS REPORT (LANDSCAPE A4) — INDIVIDUAL ---
export const generateCompositeProgressReportPDF = async (
    student: any,
    title: string,
    subjects: string[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    options?: FinalMarksheetOptions & {
        nestedMeta?: CompositeNestedMeta | null;
        attendanceDays?: { present?: number | string; total?: number | string } | null;
    }
) => {
    onProgress?.(10);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;
    const preparedStudent = await prepareMarksheetStudent(student, includePhoto);
    onProgress?.(25);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '1400px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        const resolvedClassName =
            options?.className ||
            preparedStudent?.classes?.class_name ||
            preparedStudent?.class_name ||
            '';
        const resolvedAcademicYear =
            options?.academicYear ||
            preparedStudent?.academic_year ||
            '';

        await new Promise<void>((resolve) => {
            root.render(
                <CompositeProgressReportTemplate
                    student={preparedStudent}
                    title={title}
                    subjects={subjects}
                    madrasah={preparedMadrasah}
                    lang={lang}
                    academicYear={resolvedAcademicYear}
                    className={resolvedClassName}
                    nestedMeta={options?.nestedMeta || preparedStudent?.nestedTermBreakdown || null}
                    attendanceDays={options?.attendanceDays || preparedStudent?.attendanceDays || null}
                />
            );
            setTimeout(resolve, 180);
        });
        await waitForElementReady(container, 450);
        onProgress?.(55);

        const targetEl = (container.querySelector('.pdf-page-container') || container.firstElementChild) as HTMLElement;
        const safeName = (student?.student_name || 'Student').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        const fileName = `ProgressReport_${safeName}.pdf`;

        const imgData = await captureMarksheetPage(targetEl, 'png', 2.0, 1400, 990);
        onProgress?.(85);

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);

        onProgress?.(98);
        await saveJsPdf(doc, fileName);
        onProgress?.(100);
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- COMPOSITE PROGRESS REPORT (LANDSCAPE A4) — MASS / CLASS ---
export const generateMassCompositeProgressReportPDF = async (
    students: any[],
    title: string,
    subjects: string[],
    madrasah: any,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    options?: FinalMarksheetOptions
) => {
    onProgress?.(5);
    const preparedMadrasah = await prepareMarksheetMadrasah(madrasah);
    const includePhoto = preparedMadrasah?.config_json?.modules?.student_photo === true;

    const preparedStudentsList: any[] = [];
    const BATCH_SIZE = 6;
    for (let i = 0; i < students.length; i += BATCH_SIZE) {
        const chunk = students.slice(i, i + BATCH_SIZE);
        const resolvedChunk = await Promise.all(
            chunk.map(async (student) => await prepareMarksheetStudent(student, includePhoto))
        );
        preparedStudentsList.push(...resolvedChunk);
    }
    onProgress?.(15);

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '1400px';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="composite-pdf-wrapper">
                    {preparedStudentsList.map((student, idx) => {
                        const resolvedClassName =
                            options?.className ||
                            student?.classes?.class_name ||
                            student?.class_name ||
                            '';
                        const resolvedAcademicYear =
                            options?.academicYear ||
                            student?.academic_year ||
                            '';
                        return (
                            <div key={idx} className="composite-page-slot">
                                <CompositeProgressReportTemplate
                                    student={student}
                                    title={title}
                                    subjects={subjects}
                                    madrasah={preparedMadrasah}
                                    lang={lang}
                                    academicYear={resolvedAcademicYear}
                                    className={resolvedClassName}
                                    nestedMeta={student?.nestedTermBreakdown || null}
                                    attendanceDays={student?.attendanceDays || null}
                                />
                            </div>
                        );
                    })}
                </div>
            );
            setTimeout(resolve, 250);
        });
        await waitForElementReady(container, 500);
        onProgress?.(25);

        const wrapper = container.querySelector('#composite-pdf-wrapper');
        const safeTitle = title.replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        const massFileName = `All_ProgressReports_${safeTitle}.pdf`;
        const preferFmt: 'png' | 'jpeg' = preparedStudentsList.length > 15 ? 'jpeg' : 'png';
        const ratio = preparedStudentsList.length > 25 ? 1.5 : 1.8;

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children);
            for (let i = 0; i < pages.length; i++) {
                const pageElement = (pages[i].querySelector('.pdf-page-container') || pages[i]) as HTMLElement;
                const imgData = await captureMarksheetPage(pageElement, preferFmt, ratio, 1400, 990);
                if (i > 0) doc.addPage('a4', 'l');
                addCapturedImageToPdf(doc, imgData, 0, 0, pageWidth, pageHeight);
                onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
            }
        }

        onProgress?.(98);
        await saveJsPdf(doc, massFileName);
        onProgress?.(100);
    } catch (err) {
        console.error('Error in generateMassCompositeProgressReportPDF:', err);
        throw err;
    } finally {
        try { root.unmount(); } catch {}
        if (document.body.contains(container)) {
            document.body.removeChild(container);
        }
    }
};

// --- ACCOUNTING REPORT GENERATOR ---
export const generateAccountingReportPDF = async (
    madrasah: any,
    period: string,
    stats: any,
    breakdown: any[],
    ledger: any[],
    lang: 'en' | 'bn' = 'en'
) => {
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(<AccountingReportTemplate madrasah={madrasah} lang={lang} period={period} stats={stats} breakdown={breakdown} ledger={ledger} />);
        setTimeout(resolve, 800);
    });

    const rootEl = container.firstElementChild as HTMLElement;
    rootEl.style.height = 'auto'; // allow natural expansion
    const scrollHeight = rootEl.scrollHeight;

    const imgData = await toJpeg(rootEl, {
        pixelRatio: 1.5,
        quality: 0.8,
        backgroundColor: '#ffffff',
        width: 794,
    });

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    const pxToMm = pageWidth / 794;
    const totalPdfHeight = scrollHeight * pxToMm;

    let heightLeft = totalPdfHeight;
    let position = 0;

    doc.addImage(imgData, 'JPEG', 0, position, pageWidth, totalPdfHeight, undefined, 'FAST');
    heightLeft -= pageHeight;

    while (heightLeft > 0) {
        position -= pageHeight;
        doc.addPage();
        doc.addImage(imgData, 'JPEG', 0, position, pageWidth, totalPdfHeight, undefined, 'FAST');
        heightLeft -= pageHeight;
    }
    
    root.unmount();
    document.body.removeChild(container);
    
    await saveJsPdf(doc, `Accounting_Report_${period}.pdf`);
};

// --- CLASS ROUTINE GENERATOR ---
export const generateClassRoutinePDF = async (
    madrasah: Institution | null,
    routines: ClassRoutine[],
    classes: Class[],
    days: any[],
    lang: 'en' | 'bn' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(10);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <RoutinePDFTemplate madrasah={madrasah} routines={routines} classes={classes} days={days} lang={lang} />
            </div>
        );
        setTimeout(resolve, 1000); // Give time for images to load
    });
    onProgress?.(30);

    const classRoutineFileName = `${(madrasah?.name || 'Madrasah').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}_Class_Routine.pdf`;
    const wrapper = container.querySelector('#pdf-wrapper');

    // Try server-side generation first with SolaimanLipi font
    if (wrapper) {
        try {
            const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, classRoutineFileName, 'portrait');
            const serverSuccess = await downloadServerPdf({
                html: fullHtml,
                format: 'a4',
                orientation: 'portrait',
                entity_type: 'class_routine',
                entity_id: `${madrasah?.id || 'madrasah'}_class_routine`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                filename: classRoutineFileName
            });
            if (serverSuccess) {
                onProgress?.(100);
                root.unmount();
                document.body.removeChild(container);
                return;
            }
        } catch (serverErr) {
            console.warn('Server PDF generation failed for class routine, falling back to client:', serverErr);
        }
    }

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    if (wrapper) {
        const pageContainers = wrapper.querySelectorAll('.pdf-page-container');
        
        let pageAdded = false;
        for (let i = 0; i < pageContainers.length; i++) {
            const pageElement = pageContainers[i] as HTMLElement;

            const imgData = await toJpeg(pageElement, {
                pixelRatio: 1.5,
                quality: 0.8,
                backgroundColor: '#ffffff',
                width: 794,
                height: 1123,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });

            if (pageAdded) doc.addPage();
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
            pageAdded = true;
            onProgress?.(30 + Math.floor(((i + 1) / pageContainers.length) * 65));
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, classRoutineFileName);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};

export const generateMasterClassRoutinePDF = async (
    madrasah: Institution | null,
    routines: ClassRoutine[],
    classes: Class[],
    days: any[],
    lang: 'en' | 'bn' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(10);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <MasterRoutinePDFTemplate madrasah={madrasah} routines={routines} classes={classes} days={days} lang={lang} />
            </div>
        );
        setTimeout(resolve, 1500);
    });
    onProgress?.(40);

    const masterRoutineFileName = `${(madrasah?.name || 'Madrasah').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}_Master_Routine.pdf`;
    const wrapper = container.querySelector('#pdf-wrapper');

    // Try server-side generation first with SolaimanLipi font
    if (wrapper) {
        try {
            const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, masterRoutineFileName, 'landscape');
            const serverSuccess = await downloadServerPdf({
                html: fullHtml,
                format: 'a4',
                orientation: 'landscape',
                entity_type: 'master_routine',
                entity_id: `${madrasah?.id || 'madrasah'}_master_routine`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                filename: masterRoutineFileName
            });
            if (serverSuccess) {
                onProgress?.(100);
                root.unmount();
                document.body.removeChild(container);
                return;
            }
        } catch (serverErr) {
            console.warn('Server PDF generation failed for master routine, falling back to client:', serverErr);
        }
    }

    const doc = new jsPDF('l', 'mm', 'a4'); // LANDSCAPE
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    if (wrapper) {
        const pageElement = wrapper.querySelector('.pdf-page-container') as HTMLElement;
        if (pageElement) {
            const imgData = await toJpeg(pageElement, {
                pixelRatio: 2,
                quality: 0.95,
                backgroundColor: '#ffffff',
                width: 1123,
                height: 794,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
            onProgress?.(85);
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, masterRoutineFileName);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};

// --- EXAM ROUTINE GENERATOR ---
export const generateExamRoutinePDF = async (
    madrasah: Institution | null,
    examName: string,
    routineData: any[],
    lang: 'en' | 'bn' = 'bn',
    options?: {
      routineSelectionMode?: 'all' | 'class';
      selectedRoutineClassId?: string;
      classesList?: any[];
      routineMorningTime?: string;
      routineAfternoonTime?: string;
      routineEveningTime?: string;
      routineEveningLabel?: string;
      routineInstructions?: string[];
      routinePrincipalName?: string;
      routinePrincipalMobile?: string;
      showRoutineAfternoon?: boolean;
      showRoutineEvening?: boolean;
      examYear?: string;
      themeColor?: string;
      fontScale?: number;
    },
    onProgress?: (progress: number) => void
) => {
    onProgress?.(10);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <ExamRoutinePDFTemplate 
                    madrasah={madrasah} 
                    examName={examName} 
                    routineData={routineData} 
                    lang={lang} 
                    {...options}
                />
            </div>
        );
        setTimeout(resolve, 1500); 
    });
    onProgress?.(40);

    const selectedClassObj = options?.routineSelectionMode === 'class' && options?.selectedRoutineClassId
        ? options?.classesList?.find((c: any) => c.id === options.selectedRoutineClassId)
        : null;
    const classFileSuffix = selectedClassObj?.class_name
        ? `_${selectedClassObj.class_name.replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}`
        : '';
    const examRoutineFileName = `${(madrasah?.name || 'Madrasah').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_')}${classFileSuffix}_Exam_Routine.pdf`;
    const wrapper = container.querySelector('#pdf-wrapper');

    // Try server-side generation first with SolaimanLipi font
    if (wrapper) {
        try {
            const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, examRoutineFileName, 'landscape');
            const modeKey = options?.routineSelectionMode === 'class'
                ? `class_${options?.selectedRoutineClassId || 'default'}`
                : (options?.classesList && options.classesList.length > 0
                    ? `all_${options.classesList.map((c: any) => c.id).join('_').slice(0, 60)}`
                    : 'all');
            const serverSuccess = await downloadServerPdf({
                html: fullHtml,
                format: 'a4',
                orientation: 'landscape',
                entity_type: 'exam_routine',
                entity_id: `${madrasah?.id || 'madrasah'}_${examName || 'exam'}_${modeKey}_routine`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                filename: examRoutineFileName
            });
            if (serverSuccess) {
                onProgress?.(100);
                root.unmount();
                document.body.removeChild(container);
                return;
            }
        } catch (serverErr) {
            console.warn('Server PDF generation failed for exam routine, falling back to client:', serverErr);
        }
    }

    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    if (wrapper) {
        const pageElement = wrapper.querySelector('.pdf-page-container') as HTMLElement;
        if (pageElement) {
            const imgData = await toJpeg(pageElement, {
                pixelRatio: 2.5,
                quality: 0.98,
                backgroundColor: '#ffffff',
                width: 1123,
                height: 794,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
            onProgress?.(85);
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'SLOW');
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, examRoutineFileName);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};

// --- STUDENT LIST GENERATOR ---
export const generateStudentListPDF = async (
    students: any[],
    madrasah: any,
    className?: string,
    lang: 'en' | 'bn' = 'en',
    onProgress?: (progress: number) => void,
    referenceStudents?: any[]
) => {
    onProgress?.(5);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <StudentListTemplate 
                  students={students} 
                  madrasah={madrasah} 
                  className={className} 
                  lang={lang}
                  referenceStudents={referenceStudents}
                />
            </div>
        );
        setTimeout(resolve, 1500); 
    });
    onProgress?.(25);

    const doc = new jsPDF('l', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    const wrapper = container.querySelector('#pdf-wrapper');
    if (wrapper && wrapper.children.length > 0) {
        const pages = Array.from(wrapper.children);
        for (let i = 0; i < pages.length; i++) {
            const imgData = await toPng(pages[i] as HTMLElement, {
                pixelRatio: 2.5,
                backgroundColor: '#ffffff',
                width: 1123,
                height: 794,
            });
            if (i > 0) doc.addPage();
            doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
            onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, `Student_List_${className || 'All'}.pdf`);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};

export const generateSystemPaymentReportPDF = async (
    period: string,
    report: {
        smsRechargeTotal: number;
        voiceRechargeTotal: number;
        subRechargeTotal: number;
        smsSentNum: number;
        voiceCallsNum: number;
        transactions: any[];
    },
    lang: 'en' | 'bn' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(5);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    await new Promise<void>((resolve) => {
        root.render(
            <div id="pdf-wrapper">
                <SystemPaymentReportTemplate 
                  period={period} 
                  report={report} 
                  lang={lang} 
                />
            </div>
        );
        setTimeout(resolve, 1500); 
    });
    onProgress?.(25);

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    const wrapper = container.querySelector('#pdf-wrapper');
    if (wrapper && wrapper.children.length > 0) {
        const pages = Array.from(wrapper.children);
        for (let i = 0; i < pages.length; i++) {
            const imgData = await toPng(pages[i] as HTMLElement, {
                pixelRatio: 2.5,
                backgroundColor: '#ffffff',
                width: 794,
                height: 1123,
            });
            if (i > 0) doc.addPage();
            doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
            onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
        }
    }
    
    onProgress?.(98);
    await saveJsPdf(doc, `System_Payment_Report_${period.replace(/\s+/g, '_')}.pdf`);
    root.unmount();
    document.body.removeChild(container);
    onProgress?.(100);
};

export const generateSubscriptionMatrixPDF = async (
    year: string,
    institutions: any[],
    lang: 'en' | 'bn' = 'bn',
    onProgress?: (progress: number) => void
) => {
    onProgress?.(5);
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '0';
    document.body.appendChild(container);
    const root = createRoot(container);
    
    try {
        await new Promise<void>((resolve, reject) => {
            try {
                root.render(
                    <div id="pdf-wrapper">
                        <SubscriptionMatrixTemplate 
                          year={year} 
                          institutions={institutions} 
                          lang={lang} 
                        />
                    </div>
                );
                setTimeout(resolve, 1500); 
            } catch (e) {
                reject(e);
            }
        });
        onProgress?.(25);

        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        
        const wrapper = container.querySelector('#pdf-wrapper');
        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children);
            for (let i = 0; i < pages.length; i++) {
                try {
                    const imgData = await toPng(pages[i] as HTMLElement, {
                        pixelRatio: 1.5,
                        backgroundColor: '#ffffff',
                        width: 794,
                        height: 1123,
                        skipFonts: true,
                        fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    });
                    if (i > 0) doc.addPage();
                    doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
                    onProgress?.(25 + Math.floor(((i + 1) / pages.length) * 70));
                } catch (pngErr) {
                    console.error(`toPng failed on page ${i}:`, pngErr);
                    // Fallback using toJpeg
                    const imgData = await toJpeg(pages[i] as HTMLElement, {
                        pixelRatio: 1.5,
                        backgroundColor: '#ffffff',
                        width: 794,
                        height: 1123,
                        skipFonts: true,
                        fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    });
                    if (i > 0) doc.addPage();
                    doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
                }
            }
        } else {
            throw new Error("Render wrapper not found or has no child pages.");
        }
        
        onProgress?.(98);
        await saveJsPdf(doc, `Deenora_Subscription_Matrix_${year}.pdf`);
    } catch (error: any) {
        console.error("Error in generateSubscriptionMatrixPDF:", error);
        throw error;
    } finally {
        try {
            root.unmount();
        } catch (unmountErr) {
            console.error("Root unmount failed:", unmountErr);
        }
        if (container.parentNode) {
            document.body.removeChild(container);
        }
        onProgress?.(100);
    }
};

export const generateMessagePDF = async (
  madrasah: Institution | null,
  messageData: any,
  lang: 'en' | 'bn' = 'bn',
  onProgress?: (progress: number) => void
) => {
    onProgress?.(10);

    // Preload institution logo & signature as Base64 Data URLs so html-to-image never drops them due to CORS
    let preparedMadrasah: any = madrasah ? { ...madrasah } : null;
    if (preparedMadrasah) {
        let parsedCfg: any = preparedMadrasah.config_json;
        if (typeof parsedCfg === 'string') {
            try { parsedCfg = JSON.parse(parsedCfg); } catch { parsedCfg = {}; }
        }
        parsedCfg = parsedCfg && typeof parsedCfg === 'object' ? { ...parsedCfg } : {};

        const rawLogoUrl = preparedMadrasah.logo_url || parsedCfg.logo_url;
        if (rawLogoUrl && typeof rawLogoUrl === 'string' && !rawLogoUrl.startsWith('data:')) {
            try {
                const logoDataUrl = await loadImage(rawLogoUrl);
                preparedMadrasah.logo_url = logoDataUrl;
                parsedCfg.logo_url = logoDataUrl;
            } catch (e) {
                console.warn('Could not convert message PDF logo to Data URL, using original URL:', e);
            }
        }

        const rawSigUrl = parsedCfg.signature_url;
        if (rawSigUrl && typeof rawSigUrl === 'string' && !rawSigUrl.startsWith('data:')) {
            try {
                parsedCfg.signature_url = await loadImage(rawSigUrl);
            } catch (e) {
                console.warn('Could not convert message PDF signature to Data URL, using original URL:', e);
            }
        }
        preparedMadrasah.config_json = parsedCfg;
    }

    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.top = '-9999px';
    container.style.left = '-9999px';
    container.style.width = '794px'; 
    document.body.appendChild(container);
    const root = createRoot(container);
    
    try {
        await new Promise<void>((resolve, reject) => {
            try {
                // Determine template based on class_name
                const msgClass = (messageData.class_name || '').toLowerCase();
                let TemplateComponent = <NoticePDFTemplate madrasah={preparedMadrasah} notice={messageData} lang={lang} />;
                
                if (msgClass.includes('syllabus') || msgClass.includes('suggestion')) {
                    TemplateComponent = <SyllabusPDFTemplate madrasah={preparedMadrasah} syllabus={messageData} lang={lang} />;
                } else if (msgClass.includes('diary')) {
                    TemplateComponent = <DiaryPDFTemplate madrasah={preparedMadrasah} diary={messageData} lang={lang} />;
                }

                root.render(
                    <div id="pdf-wrapper">
                        {TemplateComponent}
                    </div>
                );
                setTimeout(resolve, 1000); 
            } catch (e) {
                reject(e);
            }
        });

        // Wait for any remaining <img> elements inside #pdf-wrapper to complete loading
        const imgs = Array.from(container.querySelectorAll('img'));
        await Promise.all(
            imgs.map(img =>
                img.complete
                    ? Promise.resolve()
                    : new Promise<void>(res => {
                          const timer = setTimeout(res, 2000);
                          img.onload = () => { clearTimeout(timer); res(); };
                          img.onerror = () => { clearTimeout(timer); res(); };
                      })
            )
        );
        onProgress?.(40);

        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        
        const wrapper = container.querySelector('#pdf-wrapper');
        if (wrapper && wrapper.children.length > 0) {
            const pages = Array.from(wrapper.children);
            for (let i = 0; i < pages.length; i++) {
                try {
                    const imgData = await toPng(pages[i] as HTMLElement, {
                        pixelRatio: 1.5,
                        backgroundColor: '#ffffff',
                        width: 794,
                        height: 1123,
                        skipFonts: true,
                        fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    });
                    if (i > 0) doc.addPage();
                    doc.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
                    onProgress?.(40 + Math.floor(((i + 1) / pages.length) * 50));
                } catch (pngErr) {
                    console.error(`toPng failed on page ${i}:`, pngErr);
                    // Fallback using toJpeg
                    const imgData = await toJpeg(pages[i] as HTMLElement, {
                        pixelRatio: 1.5,
                        backgroundColor: '#ffffff',
                        width: 794,
                        height: 1123,
                        skipFonts: true,
                        fontEmbedCSS: solaimanLipiFontEmbedCSS,
                    });
                    if (i > 0) doc.addPage();
                    doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
                }
            }
        } else {
            throw new Error("Render wrapper not found or has no child pages.");
        }
        
        onProgress?.(98);
        const fileName = (messageData.class_name || '').toLowerCase().includes('suggestion') ? 'Suggestion' : (messageData.class_name || '').toLowerCase().includes('syllabus') ? 'Syllabus' : 
                         (messageData.class_name || '').toLowerCase().includes('diary') ? 'Diary' : 'Notice';
        await saveJsPdf(doc, `${fileName}_${new Date().getTime()}.pdf`);
    } catch (error: any) {
        console.error("Error in generateMessagePDF:", error);
        throw error;
    } finally {
        try {
            root.unmount();
        } catch (unmountErr) {
            console.error("Root unmount failed:", unmountErr);
        }
        if (container.parentNode) {
            document.body.removeChild(container);
        }
        onProgress?.(100);
    }
};

// --- MONTHLY CONSOLIDATED TEACHER PAYROLL SHEET PDF (LANDSCAPE A4) ---
export const generateMonthlyPayrollSheetPDF = async (
    madrasah: Institution | null,
    monthStr: string,
    rows: TeacherPayrollRow[],
    settings: PayrollSettings,
    lang: 'en' | 'bn' = 'bn'
) => {
    const [logoDataUrl, signatureDataUrl] = await Promise.all([
        loadImageSafe(madrasah?.logo_url),
        loadImageSafe(madrasah?.config_json?.signature_url),
    ]);

    const summary = summarizePayrollRows(rows);
    const ROWS_PER_FIRST_PAGE = 10;
    const ROWS_PER_NEXT_PAGE = 13;

    const pages: { rows: TeacherPayrollRow[]; startIndex: number }[] = [];
    if (rows.length === 0) {
        pages.push({ rows: [], startIndex: 0 });
    } else {
        let cursor = 0;
        while (cursor < rows.length) {
            const limit = pages.length === 0 ? ROWS_PER_FIRST_PAGE : ROWS_PER_NEXT_PAGE;
            pages.push({ rows: rows.slice(cursor, cursor + limit), startIndex: cursor });
            cursor += limit;
        }
    }

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '1123px';
    container.style.background = '#ffffff';
    container.style.zIndex = '-1';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="payroll-sheet-wrapper" style={{ width: '1123px', background: '#ffffff' }}>
                    {pages.map((p, idx) => (
                        <MonthlyPayrollSheetPageTemplate
                            key={idx}
                            madrasah={madrasah}
                            monthStr={monthStr}
                            rows={p.rows}
                            summary={summary}
                            settings={settings}
                            lang={lang}
                            logoDataUrl={logoDataUrl}
                            signatureDataUrl={signatureDataUrl}
                            startIndex={p.startIndex}
                            pageIndex={idx}
                            totalPages={pages.length}
                            isLastPage={idx === pages.length - 1}
                        />
                    ))}
                </div>
            );
            setTimeout(resolve, 350);
        });
        await waitForElementReady(container, 350);

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        const wrapper = container.querySelector('#payroll-sheet-wrapper');
        const pageEls = wrapper ? Array.from(wrapper.children) as HTMLElement[] : [];

        for (let i = 0; i < pageEls.length; i++) {
            const pageEl = pageEls[i];
            const naturalHeight = Math.max(794, Math.ceil(pageEl.scrollHeight || 794));
            const captureOpts = {
                pixelRatio: 2,
                quality: 0.92,
                backgroundColor: '#ffffff',
                width: 1123,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
                imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
                style: {
                    boxShadow: 'none',
                    transform: 'scale(1)',
                    transformOrigin: 'top left',
                },
            };
            let imgData: string;
            try {
                imgData = await toJpeg(pageEl, captureOpts);
            } catch {
                imgData = await toPng(pageEl, { ...captureOpts, pixelRatio: 1.8 });
            }
            if (i > 0) doc.addPage();
            const renderedHeightMm = (naturalHeight * pageWidth) / 1123;
            const drawScale = renderedHeightMm > pageHeight ? pageHeight / renderedHeightMm : 1;
            const drawWidth = pageWidth * drawScale;
            const drawHeight = renderedHeightMm * drawScale;
            const offsetX = (pageWidth - drawWidth) / 2;
            addCapturedImageToPdf(doc, imgData, offsetX, 0, drawWidth, drawHeight);
        }

        const safeName = (madrasah?.name || 'Deenora').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        await saveJsPdf(doc, `Salary_Sheet_${safeName}_${monthStr}.pdf`);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (container.parentNode) {
            document.body.removeChild(container);
        }
    }
};

// --- INDIVIDUAL TEACHER PAYSLIP PDF (PORTRAIT A4) ---
export const generateTeacherPayslipPDF = async (
    madrasah: Institution | null,
    monthStr: string,
    row: TeacherPayrollRow,
    settings: PayrollSettings,
    lang: 'en' | 'bn' = 'bn'
) => {
    const [logoDataUrl, signatureDataUrl] = await Promise.all([
        loadImageSafe(madrasah?.logo_url),
        loadImageSafe(madrasah?.config_json?.signature_url),
    ]);

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.width = '794px';
    container.style.background = '#ffffff';
    container.style.zIndex = '-1';
    document.body.appendChild(container);
    const root = createRoot(container);

    const safeTeacher = (row.teacherName || 'Teacher').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
    const payslipFileName = `Payslip_${safeTeacher}_${monthStr}.pdf`;

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="teacher-payslip-wrapper" style={{ width: '794px', background: '#ffffff' }}>
                    <TeacherPayslipTemplate
                        madrasah={madrasah}
                        monthStr={monthStr}
                        row={row}
                        settings={settings}
                        lang={lang}
                        logoDataUrl={logoDataUrl}
                        signatureDataUrl={signatureDataUrl}
                    />
                </div>
            );
            setTimeout(resolve, 350);
        });
        await waitForElementReady(container, 350);

        const wrapper = container.querySelector('#teacher-payslip-wrapper');
        if (wrapper) {
            try {
                const safeEntityId = `payslip_${(row.teacherId || 'teacher').replace(/[^a-zA-Z0-9_-]/g, '_')}_${monthStr.replace(/[^0-9-]/g, '')}`;
                const fullHtml = wrapHtmlForPdf(wrapper.innerHTML, payslipFileName, 'portrait');
                const serverSuccess = await downloadServerPdf({
                    html: fullHtml,
                    format: 'a4',
                    orientation: 'portrait',
                    entity_type: 'teacher_payslip_v2',
                    entity_id: safeEntityId,
                    filename: payslipFileName
                });
                if (serverSuccess) {
                    return;
                }
            } catch (serverErr) {
                console.warn('Server teacher payslip PDF failed, using client fallback:', serverErr);
            }
        }

        const pageEl = wrapper?.firstElementChild as HTMLElement | null;
        if (!pageEl) throw new Error('Payslip template failed to render');

        const naturalHeight = Math.max(1123, Math.ceil(pageEl.scrollHeight || 1123));
        const captureOpts = {
            pixelRatio: 2,
            quality: 0.94,
            backgroundColor: '#ffffff',
            width: 794,
            height: naturalHeight,
            skipFonts: true,
            fontEmbedCSS: solaimanLipiFontEmbedCSS,
            imagePlaceholder: TRANSPARENT_PNG_PLACEHOLDER,
            style: {
                boxShadow: 'none',
                transform: 'scale(1)',
                transformOrigin: 'top left',
            },
        };
        let imgData: string;
        try {
            imgData = await toPng(pageEl, captureOpts);
        } catch {
            imgData = await toJpeg(pageEl, captureOpts);
        }

        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const renderedHeightMm = (naturalHeight * pageWidth) / 794;

        // Avoid slicing table rows/signatures in half for mild overflow (up to 1.28x A4 height)
        if (renderedHeightMm <= pageHeight * 1.28) {
            const drawScale = renderedHeightMm > pageHeight ? pageHeight / renderedHeightMm : 1;
            const drawWidth = pageWidth * drawScale;
            const drawHeight = renderedHeightMm * drawScale;
            const offsetX = (pageWidth - drawWidth) / 2;
            addCapturedImageToPdf(doc, imgData, offsetX, 0, drawWidth, drawHeight);
        } else {
            let heightLeft = renderedHeightMm;
            let position = 0;
            addCapturedImageToPdf(doc, imgData, 0, position, pageWidth, renderedHeightMm);
            heightLeft -= pageHeight;

            while (heightLeft > 2) {
                position -= pageHeight;
                doc.addPage();
                addCapturedImageToPdf(doc, imgData, 0, position, pageWidth, renderedHeightMm);
                heightLeft -= pageHeight;
            }
        }

        await saveJsPdf(doc, payslipFileName);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (container.parentNode) {
            document.body.removeChild(container);
        }
    }
};

// --- MULTI-BRANCH CONSOLIDATED COMPARISON REPORT PDF (LANDSCAPE A4) ---
export const generateConsolidatedBranchReportPDF = async (
    madrasah: Institution | null,
    report: ConsolidatedReportData,
    lang: 'en' | 'bn' = 'bn'
) => {
    const [logoDataUrl, signatureDataUrl] = await Promise.all([
        loadImageSafe(madrasah?.logo_url),
        loadImageSafe(madrasah?.config_json?.signature_url),
    ]);

    const rows = report.branchesBreakdown || [];
    const ROWS_FIRST_PAGE = 9;
    const ROWS_NEXT_PAGE = 13;

    const pages: { rows: ConsolidatedBranchBreakdown[]; startIndex: number }[] = [];
    if (rows.length === 0) {
        pages.push({ rows: [], startIndex: 0 });
    } else {
        let cursor = 0;
        while (cursor < rows.length) {
            const limit = pages.length === 0 ? ROWS_FIRST_PAGE : ROWS_NEXT_PAGE;
            pages.push({ rows: rows.slice(cursor, cursor + limit), startIndex: cursor });
            cursor += limit;
        }
    }

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.background = '#ffffff';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="consolidated-branch-pdf-wrapper">
                    {pages.map((p, idx) => (
                        <ConsolidatedBranchPdfPageTemplate
                            key={idx}
                            madrasah={madrasah}
                            report={report}
                            rows={p.rows}
                            lang={lang}
                            logoDataUrl={logoDataUrl}
                            signatureDataUrl={signatureDataUrl}
                            startIndex={p.startIndex}
                            pageIndex={idx}
                            totalPages={pages.length}
                            isLastPage={idx === pages.length - 1}
                        />
                    ))}
                </div>
            );
            setTimeout(resolve, 600);
        });

        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();

        const wrapper = container.querySelector('#consolidated-branch-pdf-wrapper');
        const pageEls = wrapper ? (Array.from(wrapper.children) as HTMLElement[]) : [];

        for (let i = 0; i < pageEls.length; i++) {
            const pageEl = pageEls[i];
            const naturalHeight = Math.max(794, pageEl.scrollHeight);
            const imgData = await toJpeg(pageEl, {
                pixelRatio: 2,
                quality: 0.92,
                backgroundColor: '#ffffff',
                width: 1123,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
            if (i > 0) doc.addPage();
            const renderedHeightMm = (naturalHeight * pageWidth) / 1123;
            const drawHeight = Math.min(pageHeight, renderedHeightMm);
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, drawHeight, undefined, 'FAST');
        }

        const safeName = (madrasah?.name || 'Deenora').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        await saveJsPdf(doc, `Consolidated_Branches_${safeName}_${report.month}.pdf`);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (container.parentNode) {
            document.body.removeChild(container);
        }
    }
};

export interface HomeworkMonthlyPdfRow {
    student_id: string;
    roll: string | number;
    student_name: string;
    total_checked: number;
    done_count: number;
    not_done_count: number;
    percentage: number;
}

export interface HomeworkMonthlyPdfParams {
    madrasah: Institution | null;
    className: string;
    monthLabel: string;
    subjectLabel: string;
    rows: HomeworkMonthlyPdfRow[];
    totals: {
        totalChecks: number;
        totalDone: number;
        totalNotDone: number;
        overallPct: number;
    };
    lang?: 'en' | 'bn';
}

// --- HOMEWORK MONTHLY REPORT PDF (PORTRAIT A4) ---
export const generateHomeworkMonthlyPDF = async (params: HomeworkMonthlyPdfParams) => {
    const { madrasah, className, monthLabel, subjectLabel, rows, totals, lang = 'bn' } = params;
    const isBn = lang === 'bn';
    const toBnDigits = (v: string | number) => {
        if (!isBn) return String(v);
        const map = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
        return String(v).replace(/\d/g, (d) => map[Number(d)]);
    };

    const logoDataUrl = await loadImageSafe(madrasah?.logo_url);
    const ROWS_FIRST_PAGE = 22;
    const ROWS_NEXT_PAGE = 28;

    const pages: { rows: HomeworkMonthlyPdfRow[]; startIndex: number }[] = [];
    if (rows.length === 0) {
        pages.push({ rows: [], startIndex: 0 });
    } else {
        let cursor = 0;
        while (cursor < rows.length) {
            const limit = pages.length === 0 ? ROWS_FIRST_PAGE : ROWS_NEXT_PAGE;
            pages.push({ rows: rows.slice(cursor, cursor + limit), startIndex: cursor });
            cursor += limit;
        }
    }

    const printedDate = new Date().toLocaleDateString(isBn ? 'bn-BD' : 'en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.background = '#ffffff';
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
        await new Promise<void>((resolve) => {
            root.render(
                <div id="homework-monthly-pdf-wrapper" className="font-solaiman bg-white text-slate-900">
                    {pages.map((p, pageIdx) => {
                        const isFirst = pageIdx === 0;
                        const isLast = pageIdx === pages.length - 1;
                        return (
                            <div
                                key={pageIdx}
                                style={{
                                    width: '794px',
                                    minHeight: '1123px',
                                    padding: '32px 34px',
                                    backgroundColor: '#ffffff',
                                    boxSizing: 'border-box',
                                    display: 'flex',
                                    flexDirection: 'column',
                                }}
                            >
                                {/* Header */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '2px solid #1e3a8a', paddingBottom: '12px', marginBottom: '14px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        {logoDataUrl ? (
                                            <img
                                                src={logoDataUrl}
                                                alt="Logo"
                                                style={{ width: '54px', height: '54px', objectFit: 'contain', borderRadius: '8px' }}
                                            />
                                        ) : null}
                                        <div>
                                            <div style={{ fontSize: '20px', fontWeight: 800, color: '#1e3a8a', lineHeight: 1.2 }}>
                                                {madrasah?.name || (isBn ? 'শিক্ষাপ্রতিষ্ঠান' : 'Institution')}
                                            </div>
                                            {madrasah?.address ? (
                                                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                                                    {madrasah.address}
                                                </div>
                                            ) : null}
                                        </div>
                                    </div>
                                    <div style={{ textAlign: 'right' }}>
                                        <div style={{ display: 'inline-block', backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '5px 12px', fontSize: '13px', fontWeight: 700 }}>
                                            {isBn ? 'মাসিক হোমওয়ার্ক রিপোর্ট' : 'Monthly Homework Report'}
                                        </div>
                                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                                            {isBn ? `তারিখ: ${printedDate}` : `Printed: ${printedDate}`}
                                        </div>
                                    </div>
                                </div>

                                {/* Metadata & Summary Strip on First Page */}
                                {isFirst ? (
                                    <>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 14px', marginBottom: '12px', fontSize: '13px' }}>
                                            <div><strong>{isBn ? 'শ্রেণি:' : 'Class:'}</strong> {className}</div>
                                            <div><strong>{isBn ? 'মাস:' : 'Month:'}</strong> {monthLabel}</div>
                                            <div><strong>{isBn ? 'বিষয়:' : 'Subject:'}</strong> {subjectLabel}</div>
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', marginBottom: '14px' }}>
                                            <div style={{ backgroundColor: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '8px 10px', textAlign: 'center' }}>
                                                <div style={{ fontSize: '11px', color: '#475569' }}>{isBn ? 'মোট শিক্ষার্থী' : 'Students'}</div>
                                                <div style={{ fontSize: '17px', fontWeight: 800, color: '#0f172a' }}>{toBnDigits(rows.length)}</div>
                                            </div>
                                            <div style={{ backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', padding: '8px 10px', textAlign: 'center' }}>
                                                <div style={{ fontSize: '11px', color: '#047857' }}>{isBn ? 'মোট করেছে' : 'Total Done'}</div>
                                                <div style={{ fontSize: '17px', fontWeight: 800, color: '#065f46' }}>{toBnDigits(totals.totalDone)}</div>
                                            </div>
                                            <div style={{ backgroundColor: '#fff1f2', border: '1px solid #fecdd3', borderRadius: '8px', padding: '8px 10px', textAlign: 'center' }}>
                                                <div style={{ fontSize: '11px', color: '#be123c' }}>{isBn ? 'মোট করেনি' : 'Not Done'}</div>
                                                <div style={{ fontSize: '17px', fontWeight: 800, color: '#9f1239' }}>{toBnDigits(totals.totalNotDone)}</div>
                                            </div>
                                            <div style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '8px 10px', textAlign: 'center' }}>
                                                <div style={{ fontSize: '11px', color: '#1d4ed8' }}>{isBn ? 'গড় সম্পন্নের হার' : 'Overall Rate'}</div>
                                                <div style={{ fontSize: '17px', fontWeight: 800, color: '#1e3a8a' }}>{toBnDigits(totals.overallPct)}%</div>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div style={{ fontSize: '12px', color: '#475569', marginBottom: '10px', display: 'flex', justifyContent: 'space-between' }}>
                                        <span>{className} • {monthLabel} • {subjectLabel}</span>
                                        <span>{isBn ? `পৃষ্ঠা ${toBnDigits(pageIdx + 1)} / ${toBnDigits(pages.length)}` : `Page ${pageIdx + 1} / ${pages.length}`}</span>
                                    </div>
                                )}

                                {/* Table */}
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#1e3a8a', color: '#ffffff' }}>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '48px', textAlign: 'center' }}>{isBn ? 'ক্রম' : 'SL'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '68px', textAlign: 'center' }}>{isBn ? 'রোল' : 'Roll'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 10px', textAlign: 'left' }}>{isBn ? 'শিক্ষার্থীর নাম' : 'Student Name'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '92px', textAlign: 'center' }}>{isBn ? 'মোট চেক দিন' : 'Checked'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '84px', textAlign: 'center' }}>{isBn ? 'করেছে' : 'Done'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '84px', textAlign: 'center' }}>{isBn ? 'করেনি' : 'Not Done'}</th>
                                            <th style={{ border: '1px solid #1e3a8a', padding: '8px 6px', width: '92px', textAlign: 'center' }}>{isBn ? 'শতকরা হার' : 'Rate %'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {p.rows.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} style={{ border: '1px solid #cbd5e1', padding: '24px', textAlign: 'center', color: '#64748b' }}>
                                                    {isBn ? 'কোনো তথ্য পাওয়া যায়নি।' : 'No records found.'}
                                                </td>
                                            </tr>
                                        ) : (
                                            p.rows.map((r, idx) => {
                                                const rateBg = r.total_checked === 0
                                                    ? '#f1f5f9'
                                                    : r.percentage >= 80
                                                        ? '#dcfce7'
                                                        : r.percentage >= 50
                                                            ? '#fef3c7'
                                                            : '#ffe4e6';
                                                const rateColor = r.total_checked === 0
                                                    ? '#475569'
                                                    : r.percentage >= 80
                                                        ? '#166534'
                                                        : r.percentage >= 50
                                                            ? '#92400e'
                                                            : '#9f1239';
                                                return (
                                                    <tr key={r.student_id || idx} style={{ backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc' }}>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 600 }}>
                                                            {toBnDigits(p.startIndex + idx + 1)}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 700 }}>
                                                            {toBnDigits(r.roll)}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 10px', fontWeight: 700, color: '#0f172a' }}>
                                                            {r.student_name}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 700 }}>
                                                            {toBnDigits(r.total_checked)}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 700, color: '#047857' }}>
                                                            {toBnDigits(r.done_count)}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 700, color: '#be123c' }}>
                                                            {toBnDigits(r.not_done_count)}
                                                        </td>
                                                        <td style={{ border: '1px solid #cbd5e1', padding: '7px 6px', textAlign: 'center', fontWeight: 800, backgroundColor: rateBg, color: rateColor }}>
                                                            {r.total_checked > 0 ? `${toBnDigits(r.percentage)}%` : '-'}
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>

                                {/* Footer / Signatures */}
                                <div style={{ marginTop: 'auto', paddingTop: '24px' }}>
                                    {isLast ? (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '16px 24px 8px' }}>
                                            <div style={{ textAlign: 'center', width: '170px', borderTop: '1px solid #334155', paddingTop: '5px', fontSize: '12px', fontWeight: 700 }}>
                                                {isBn ? 'শ্রেণি শিক্ষকের স্বাক্ষর' : 'Class Teacher Signature'}
                                            </div>
                                            <div style={{ textAlign: 'center', width: '170px', borderTop: '1px solid #334155', paddingTop: '5px', fontSize: '12px', fontWeight: 700 }}>
                                                {isBn ? 'প্রতিষ্ঠান প্রধানের স্বাক্ষর' : 'Head of Institution'}
                                            </div>
                                        </div>
                                    ) : null}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#64748b', borderTop: '1px solid #e2e8f0', paddingTop: '6px', marginTop: '6px' }}>
                                        <span>{madrasah?.name || ''}</span>
                                        <span>{isBn ? `পৃষ্ঠা ${toBnDigits(pageIdx + 1)} / ${toBnDigits(pages.length)}` : `Page ${pageIdx + 1} / ${pages.length}`}</span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            );
            setTimeout(resolve, 450);
        });

        const doc = new jsPDF('p', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const wrapper = container.querySelector('#homework-monthly-pdf-wrapper');
        const pageEls = wrapper ? (Array.from(wrapper.children) as HTMLElement[]) : [];

        for (let i = 0; i < pageEls.length; i++) {
            const pageEl = pageEls[i];
            const naturalHeight = Math.max(1123, pageEl.scrollHeight);
            const imgData = await toJpeg(pageEl, {
                pixelRatio: 2,
                quality: 0.92,
                backgroundColor: '#ffffff',
                width: 794,
                height: naturalHeight,
                skipFonts: true,
                fontEmbedCSS: solaimanLipiFontEmbedCSS,
            });
            if (i > 0) doc.addPage();
            const renderedHeightMm = (naturalHeight * pageWidth) / 794;
            const drawHeight = Math.min(pageHeight, renderedHeightMm);
            doc.addImage(imgData, 'JPEG', 0, 0, pageWidth, drawHeight, undefined, 'FAST');
        }

        const safeClass = (className || 'Class').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        const safeMonth = (monthLabel || 'Month').replace(/[^a-zA-Z0-9_\u0980-\u09FF-]/g, '_');
        await saveJsPdf(doc, `Homework_Report_${safeClass}_${safeMonth}.pdf`);
    } finally {
        try {
            root.unmount();
        } catch {}
        if (container.parentNode) {
            document.body.removeChild(container);
        }
    }
};



