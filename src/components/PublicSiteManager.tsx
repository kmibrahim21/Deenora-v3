import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Globe,
  Layout,
  Link2,
  Loader2,
  MapPin,
  Palette,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Share2,
  Trash2,
  User,
  UserCheck,
  Users,
  X,
  XCircle,
  AlertCircle,
  Calendar,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  Camera,
  Image as ImageIcon,
  Megaphone,
  Quote,
  Search,
  ShieldCheck,
  Smartphone,
  Upload,
  Wallet,
  Landmark,
} from 'lucide-react';
import { supabase, getAuthHeaders } from 'supabase';
import { Institution, Language } from 'types';
import { packStudentNotesWithExtra } from 'utils/studentExtraFields';
import { isValidUUID } from 'utils/validation';
import { toBnDigit } from 'utils/calendarUtils';
import { sendAutoAdmissionSms } from 'utils/admissionSms';
import { requestManager } from 'services/RequestManager';

export type PublicSiteThemePreset =
  | 'madrasah_classic'
  | 'madrasah_noor'
  | 'academic_modern'
  | 'academic_vibrant';

export type PublicResultSearchMode = 'roll' | 'reg_no' | 'reg_or_phone';

export type PublicPaymentAccountType = 'personal' | 'merchant' | 'agent';

export interface PublicOnlinePaymentConfig {
  enabled: boolean;
  title?: string;
  instruction?: string;
  enable_trx_form?: boolean;
  bkash_number?: string;
  bkash_type?: PublicPaymentAccountType;
  nagad_number?: string;
  nagad_type?: PublicPaymentAccountType;
  rocket_number?: string;
  rocket_type?: PublicPaymentAccountType;
  bank_details?: string;
}

interface PublicPaymentSubmissionRow {
  id: string;
  title?: string;
  message?: string;
  sender_name?: string;
  created_at?: string;
  parsed: {
    payer_name: string;
    payer_phone: string;
    method: string;
    amount: number;
    purpose: string;
    trx_id: string;
    student_note: string;
    submitted_at?: string;
  };
}

const DEFAULT_ONLINE_PAYMENT_TITLE = 'অনলাইন পেমেন্ট / দান ও অনুদান';

function normalizePaymentAccountType(raw: any): PublicPaymentAccountType {
  const s = String(raw || '').trim().toLowerCase();
  return s === 'merchant' || s === 'agent' ? s : 'personal';
}

function createDefaultOnlinePayment(): PublicOnlinePaymentConfig {
  return {
    enabled: false,
    title: DEFAULT_ONLINE_PAYMENT_TITLE,
    instruction: '',
    enable_trx_form: false,
    bkash_number: '',
    bkash_type: 'personal',
    nagad_number: '',
    nagad_type: 'personal',
    rocket_number: '',
    rocket_type: 'personal',
    bank_details: '',
  };
}

function extractOnlinePaymentConfig(raw: any): PublicOnlinePaymentConfig {
  if (!raw || typeof raw !== 'object') return createDefaultOnlinePayment();
  return {
    enabled: Boolean(raw.enabled),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_ONLINE_PAYMENT_TITLE,
    instruction: typeof raw.instruction === 'string' ? raw.instruction : '',
    enable_trx_form: Boolean(raw.enable_trx_form),
    bkash_number: typeof raw.bkash_number === 'string' ? raw.bkash_number : '',
    bkash_type: normalizePaymentAccountType(raw.bkash_type),
    nagad_number: typeof raw.nagad_number === 'string' ? raw.nagad_number : '',
    nagad_type: normalizePaymentAccountType(raw.nagad_type),
    rocket_number: typeof raw.rocket_number === 'string' ? raw.rocket_number : '',
    rocket_type: normalizePaymentAccountType(raw.rocket_type),
    bank_details: typeof raw.bank_details === 'string' ? raw.bank_details : '',
  };
}

function parsePublicPaymentSubmissionRow(row: any): PublicPaymentSubmissionRow {
  let obj: any = {};
  if (row?.message) {
    if (typeof row.message === 'string') {
      try {
        obj = JSON.parse(row.message) || {};
      } catch {
        obj = {};
      }
    } else if (typeof row.message === 'object') {
      obj = row.message;
    }
  }
  return {
    id: String(row?.id || ''),
    title: typeof row?.title === 'string' ? row.title : '',
    message: typeof row?.message === 'string' ? row.message : '',
    sender_name: typeof row?.sender_name === 'string' ? row.sender_name : '',
    created_at: typeof row?.created_at === 'string' ? row.created_at : '',
    parsed: {
      payer_name: String(obj.payer_name || row?.sender_name || 'অজানা প্রেরক').trim(),
      payer_phone: String(obj.payer_phone || '').trim(),
      method: String(obj.method || 'Online').trim(),
      amount: Number(obj.amount) || 0,
      purpose: String(obj.purpose || 'অনলাইন পেমেন্ট').trim(),
      trx_id: String(obj.trx_id || '').trim(),
      student_note: String(obj.student_note || '').trim(),
      submitted_at: typeof obj.submitted_at === 'string' ? obj.submitted_at : row?.created_at,
    },
  };
}

interface PublicSiteNoticeItem {
  id: string;
  title: string;
  message: string;
  created_at: string;
}

interface PublicSiteFormState {
  theme_preset: PublicSiteThemePreset;
  admission_open: boolean;
  admission_note: string;
  hero_image_url: string;
  ticker_text: string;
  english_name: string;
  tagline: string;
  about: string;
  established_year: string;
  office_hours: string;
  principal_name: string;
  principal_title: string;
  principal_message: string;
  principal_photo_url: string;
  gallery_urls: string[];
  facebook_url: string;
  youtube_url: string;
  map_url: string;
  show_student_count: boolean;
  show_teachers: boolean;
  result_search_mode: PublicResultSearchMode;
  online_payment: PublicOnlinePaymentConfig;
}

function resolveResultSearchMode(raw: any): PublicResultSearchMode {
  if (raw === 'reg_no' || raw === 'reg_or_phone') return raw;
  return 'roll';
}

const MAX_GALLERY_PHOTOS = 12;

function getDefaultThemePreset(institutionType?: string): PublicSiteThemePreset {
  return institutionType === 'madrasah' || !institutionType ? 'madrasah_classic' : 'academic_modern';
}

function resolveThemePreset(raw: any, institutionType?: string): PublicSiteThemePreset {
  const isMadrasah = institutionType === 'madrasah' || !institutionType;
  if (isMadrasah) {
    return raw === 'madrasah_noor' ? 'madrasah_noor' : 'madrasah_classic';
  }
  return raw === 'academic_vibrant' ? 'academic_vibrant' : 'academic_modern';
}

function createDefaultForm(institutionType?: string): PublicSiteFormState {
  return {
    theme_preset: getDefaultThemePreset(institutionType),
    admission_open: true,
    admission_note: '',
    hero_image_url: '',
    ticker_text: '',
    english_name: '',
    tagline: '',
    about: '',
    established_year: '',
    office_hours: '',
    principal_name: '',
    principal_title: '',
    principal_message: '',
    principal_photo_url: '',
    gallery_urls: [],
    facebook_url: '',
    youtube_url: '',
    map_url: '',
    show_student_count: true,
    show_teachers: true,
    result_search_mode: 'roll',
    online_payment: createDefaultOnlinePayment(),
  };
}

function parseConfigJson(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

function extractPublicSiteForm(rawConfig: any, institutionType?: string): PublicSiteFormState {
  const cfg = parseConfigJson(rawConfig);
  const ps = cfg?.public_site && typeof cfg.public_site === 'object' ? cfg.public_site : {};
  const gallery = Array.isArray(ps.gallery_urls)
    ? ps.gallery_urls
        .filter((u: any) => typeof u === 'string' && u.trim())
        .map((u: string) => u.trim())
        .slice(0, MAX_GALLERY_PHOTOS)
    : [];
  return {
    theme_preset: resolveThemePreset(ps.theme_preset, institutionType),
    admission_open: ps.admission_open !== false,
    admission_note: typeof ps.admission_note === 'string' ? ps.admission_note : '',
    hero_image_url: typeof ps.hero_image_url === 'string' ? ps.hero_image_url : '',
    ticker_text: typeof ps.ticker_text === 'string' ? ps.ticker_text : '',
    english_name: typeof ps.english_name === 'string' ? ps.english_name : '',
    tagline: typeof ps.tagline === 'string' ? ps.tagline : '',
    about: typeof ps.about === 'string' ? ps.about : '',
    established_year: typeof ps.established_year === 'string' ? ps.established_year : '',
    office_hours: typeof ps.office_hours === 'string' ? ps.office_hours : '',
    principal_name: typeof ps.principal_name === 'string' ? ps.principal_name : '',
    principal_title: typeof ps.principal_title === 'string' ? ps.principal_title : '',
    principal_message: typeof ps.principal_message === 'string' ? ps.principal_message : '',
    principal_photo_url: typeof ps.principal_photo_url === 'string' ? ps.principal_photo_url : '',
    gallery_urls: gallery,
    facebook_url: typeof ps.facebook_url === 'string' ? ps.facebook_url : '',
    youtube_url: typeof ps.youtube_url === 'string' ? ps.youtube_url : '',
    map_url: typeof ps.map_url === 'string' ? ps.map_url : '',
    show_student_count: ps.show_student_count !== false,
    show_teachers: ps.show_teachers !== false,
    result_search_mode: resolveResultSearchMode(ps.result_search_mode),
    online_payment: extractOnlinePaymentConfig(ps.online_payment),
  };
}

function extractPublicSiteNotices(rawConfig: any): PublicSiteNoticeItem[] {
  const cfg = parseConfigJson(rawConfig);
  const rawNotices = Array.isArray(cfg?.public_site?.notices) ? cfg.public_site.notices : [];
  return rawNotices
    .filter(
      (n: any) =>
        n &&
        typeof n === 'object' &&
        (String(n.title || '').trim() || String(n.message || '').trim())
    )
    .map((n: any, idx: number) => ({
      id: typeof n.id === 'string' && n.id.trim() ? n.id.trim() : `site_notice_${idx}`,
      title: String(n.title || '').trim().slice(0, 160),
      message: String(n.message || '').trim().slice(0, 2000),
      created_at:
        typeof n.created_at === 'string' && !Number.isNaN(Date.parse(n.created_at))
          ? n.created_at
          : new Date().toISOString(),
    }))
    .sort((a: PublicSiteNoticeItem, b: PublicSiteNoticeItem) => {
      return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    })
    .slice(0, 25);
}

function getEditorCopy(institutionType?: string, isBn = true) {
  if (institutionType === 'choching') {
    return {
      principalSection: isBn ? 'পরিচালকের বাণী ও ছবি' : "Director's Message & Photo",
      principalNameLabel: isBn ? 'পরিচালকের নাম' : 'Director Name',
      principalNamePlaceholder: isBn ? 'যেমন: মোঃ তানভীর আহমেদ' : 'e.g., Tanvir Ahmed',
      principalTitleLabel: isBn ? 'পদবী' : 'Title / Designation',
      principalTitlePlaceholder: isBn ? 'যেমন: পরিচালক / চিফ মেন্টর' : 'e.g., Director / Chief Mentor',
      principalMsgLabel: isBn ? 'পরিচালকের বাণী' : 'Director Message',
      principalMsgPlaceholder: isBn
        ? 'শিক্ষার্থী ও অভিভাবকদের উদ্দেশ্যে পরিচালকের গাইডলাইন ও শুভেচ্ছা বাণী লিখুন...'
        : 'Inspiring message from the Director...',
      principalPhotoToast: isBn ? 'পরিচালকের ছবি প্রস্তুত' : 'Director photo ready',
      taglinePlaceholder: isBn
        ? 'যেমন: সঠিক গাইডলাইন ও নিয়মিত মডেল টেস্টের মাধ্যমে কাঙ্ক্ষিত সাফল্যের বিশ্বস্ত ঠিকানা'
        : 'Short tagline displayed in hero section',
      aboutPlaceholder: isBn
        ? 'কোচিং সেন্টারের লক্ষ্য, ব্যাচ পদ্ধতি, লেকচার ও মডেল টেস্ট ব্যবস্থা সম্পর্কে লিখুন...'
        : 'Write about your batches, mentorship & test system...',
      galleryHint: isBn
        ? 'ক্লাসরুম, সেমিনার বা সফল শিক্ষার্থীদের সর্বোচ্চ ১২টি ছবি আপলোড করতে পারেন।'
        : 'Upload up to 12 classroom or seminar photos.',
      tickerPlaceholder: isBn
        ? 'যেমন: নতুন ব্যাচে ভর্তি চলছে — ঘরে বসেই অনলাইন আবেদন করুন!'
        : 'Announcement shown in the top notice bar',
    };
  }

  if (institutionType === 'school' || institutionType === 'kindergarten') {
    return {
      principalSection: isBn
        ? 'প্রধান শিক্ষক / অধ্যক্ষের বাণী ও ছবি'
        : "Head Teacher / Principal's Message & Photo",
      principalNameLabel: isBn ? 'প্রধান শিক্ষক / অধ্যক্ষের নাম' : 'Head Teacher / Principal Name',
      principalNamePlaceholder: isBn ? 'যেমন: মোঃ আব্দুর রহমান' : 'e.g., Abdur Rahman',
      principalTitleLabel: isBn ? 'পদবী' : 'Title / Designation',
      principalTitlePlaceholder:
        institutionType === 'kindergarten'
          ? isBn
            ? 'যেমন: অধ্যক্ষ'
            : 'e.g., Principal'
          : isBn
            ? 'যেমন: প্রধান শিক্ষক / অধ্যক্ষ'
            : 'e.g., Head Teacher / Principal',
      principalMsgLabel: isBn ? 'প্রধান শিক্ষক / অধ্যক্ষের বাণী' : 'Principal Message',
      principalMsgPlaceholder: isBn
        ? 'শিক্ষার্থী ও অভিভাবকদের উদ্দেশ্যে প্রতিষ্ঠান প্রধানের শুভেচ্ছা বাণী লিখুন...'
        : 'Inspiring message from the Principal...',
      principalPhotoToast: isBn ? 'অধ্যক্ষের ছবি প্রস্তুত' : 'Principal photo ready',
      taglinePlaceholder:
        institutionType === 'kindergarten'
          ? isBn
            ? 'যেমন: আনন্দঘন ও নিরাপদ পরিবেশে শিশুদের মেধা বিকাশের আদর্শ শিক্ষালয়'
            : 'Short tagline displayed in hero section'
          : isBn
            ? 'যেমন: আধুনিক ও মানসম্মত শিক্ষার মাধ্যমে মেধাবী ও সুনাগরিক গড়ার বিদ্যাপীঠ'
            : 'Short tagline displayed in hero section',
      aboutPlaceholder: isBn
        ? 'প্রতিষ্ঠানের লক্ষ্য, শিক্ষা ব্যবস্থা, বিজ্ঞান ল্যাব ও সহ-শিক্ষা কার্যক্রম সম্পর্কে লিখুন...'
        : 'Write a short introduction about your school...',
      galleryHint: isBn
        ? 'ক্লাসরুম, ক্যাম্পাস ভবন বা শিক্ষা কার্যক্রমের সর্বোচ্চ ১২টি ছবি আপলোড করতে পারেন।'
        : 'Upload up to 12 campus or activity photos.',
      tickerPlaceholder: isBn
        ? 'যেমন: ২০২৬ শিক্ষাবর্ষের সকল শ্রেণিতে অনলাইন ভর্তি আবেদন চলছে!'
        : 'Announcement shown in the top notice bar',
    };
  }

  return {
    principalSection: isBn ? 'মুহতামিম / অধ্যক্ষের বাণী ও ছবি' : "Muhtamim / Principal's Message & Photo",
    principalNameLabel: isBn ? 'মুহতামিম / অধ্যক্ষের নাম' : 'Muhtamim / Principal Name',
    principalNamePlaceholder: isBn ? 'যেমন: মাওলানা মুফতি আব্দুল্লাহ' : 'e.g., Maulana Mufti Abdullah',
    principalTitleLabel: isBn ? 'পদবী' : 'Title / Designation',
    principalTitlePlaceholder: isBn ? 'যেমন: মুহতামিম / অধ্যক্ষ' : 'e.g., Muhtamim / Principal',
    principalMsgLabel: isBn ? 'মুহতামিম / অধ্যক্ষের বাণী' : 'Muhtamim / Principal Message',
    principalMsgPlaceholder: isBn
      ? 'শিক্ষার্থী ও অভিভাবকদের উদ্দেশ্যে প্রতিষ্ঠান প্রধানের শুভেচ্ছা বাণী লিখুন...'
      : 'Inspiring message from the Muhtamim / Principal...',
    principalPhotoToast: isBn ? 'মুহতামিমের ছবি প্রস্তুত' : 'Principal photo ready',
    taglinePlaceholder: isBn
      ? 'যেমন: দ্বীনি ও আধুনিক শিক্ষার সমন্বয়ে আদর্শ মানুষ গড়ার নির্ভরযোগ্য প্রতিষ্ঠান'
      : 'Short tagline displayed in hero section',
    aboutPlaceholder: isBn
      ? 'প্রতিষ্ঠানের লক্ষ্য, শিক্ষা ব্যবস্থা ও আবাসিক সুযোগ-সুবিধা সম্পর্কে লিখুন...'
      : 'Write a short introduction about your institution...',
    galleryHint: isBn
      ? 'ক্লাসরুম, মাদরাসা ভবন বা অনুষ্ঠানের সর্বোচ্চ ১২টি ছবি আপলোড করতে পারেন।'
      : 'Upload up to 12 campus or event photos.',
    tickerPlaceholder: isBn
      ? 'যেমন: ২০২৬ শিক্ষাবর্ষের সকল বিভাগে অনলাইন ভর্তি আবেদন চলছে!'
      : 'Announcement shown in the top notice bar',
  };
}

function validateOptionalHttpUrl(raw: string): { valid: boolean; cleaned: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, cleaned: '' };
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return { valid: false, cleaned: trimmed };
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname.includes('.')
    ) {
      return { valid: true, cleaned: parsed.toString() };
    }
    return { valid: false, cleaned: trimmed };
  } catch {
    return { valid: false, cleaned: trimmed };
  }
}

async function compressImage(
  file: File,
  maxWidth = 900,
  maxBytes = 75 * 1024
): Promise<{ dataUrl: string; sizeKB: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ছবি পড়া সম্ভব হয়নি'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('সঠিক ছবি ফাইল নির্বাচন করুন'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('ব্রাউজার ক্যানভাস সাপোর্ট করছে না'));
          return;
        }

        let targetWidth = Math.min(maxWidth, img.width || maxWidth);
        let quality = 0.84;
        let dataUrl = '';
        let byteSize = Infinity;

        for (let step = 0; step < 10; step++) {
          const scale = img.width > 0 ? Math.min(1, targetWidth / img.width) : 1;
          const w = Math.max(120, Math.round((img.width || targetWidth) * scale));
          const h = Math.max(120, Math.round((img.height || targetWidth) * scale));
          canvas.width = w;
          canvas.height = h;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          dataUrl = canvas.toDataURL('image/jpeg', quality);
          const commaIdx = dataUrl.indexOf(',');
          const b64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
          byteSize = Math.ceil((b64.length * 3) / 4);

          if (byteSize <= maxBytes) break;

          if (quality > 0.45) {
            quality = Number((quality - 0.12).toFixed(2));
          } else {
            targetWidth = Math.round(targetWidth * 0.78);
          }
        }

        resolve({ dataUrl, sizeKB: Math.max(1, Math.round(byteSize / 1024)) });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export interface OnlineAdmissionRow {
  id: string;
  institution_id: string;
  class_id: string;
  academic_year_id?: string | null;
  student_name: string;
  name_en?: string | null;
  student_name_en?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  father_name?: string | null;
  mother_name?: string | null;
  guardian_name?: string | null;
  guardian_phone: string;
  address?: string | null;
  previous_institution?: string | null;
  photo_url?: string | null;
  notes?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at?: string;
}

function extractAdmissionMotherName(app: OnlineAdmissionRow): string {
  if (typeof app.mother_name === 'string' && app.mother_name.trim()) {
    return app.mother_name.trim();
  }
  if (typeof app.notes === 'string' && app.notes) {
    const match = app.notes.match(/\[MOTHER_NAME:([^\]]+)\]/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return '';
}

function extractAdmissionSessionId(app: OnlineAdmissionRow): string | null {
  if (app.academic_year_id && isValidUUID(app.academic_year_id)) {
    return app.academic_year_id;
  }
  if (typeof app.notes === 'string' && app.notes) {
    const match = app.notes.match(/\[SESSION_ID:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i);
    if (match?.[1] && isValidUUID(match[1])) {
      return match[1];
    }
  }
  return null;
}

interface PublicSiteManagerProps {
  madrasah: Institution | null;
  lang: Language;
  activeYear?: { id?: string } | null;
  classesList?: Array<{ id: string; class_name: string }>;
  onApproved?: (admittedClassId: string) => void;
  onUpdated?: () => void;
  onPendingCountChange?: (count: number) => void;
  onBack?: () => void;
  isPageMode?: boolean;
}

function isSafeImageSrc(src?: string | null): boolean {
  if (!src) return false;
  return src.startsWith('https://') || src.startsWith('http://') || src.startsWith('data:image/');
}

function formatDateBn(iso?: string | null, isBn = true): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return isBn ? toBnDigit(iso) : iso;
    return d.toLocaleDateString(isBn ? 'bn-BD' : 'en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return isBn ? toBnDigit(iso) : iso;
  }
}

interface TemplateOption {
  id: PublicSiteThemePreset;
  nameBn: string;
  nameEn: string;
  subtitleBn: string;
  subtitleEn: string;
}

const MADRASAH_TEMPLATES: TemplateOption[] = [
  {
    id: 'madrasah_classic',
    nameBn: 'মাদ্রাসা ক্লাসিক (Classic Royal & Arch)',
    nameEn: 'Madrasah Classic (Royal & Arch)',
    subtitleBn: 'ঐতিহ্যবাহী দ্বীনি ও আধুনিক এডিটোরিয়াল ডিজাইন',
    subtitleEn: 'Traditional Islamic & modern split editorial layout',
  },
  {
    id: 'madrasah_noor',
    nameBn: 'মাদ্রাসা নূর (Modern Emerald & Gold)',
    nameEn: 'Madrasah Noor (Emerald & Gold)',
    subtitleBn: 'আধুনিক এমেরাল্ড ও সোনালি প্রিমিয়াম ইসলামিক লেআউট',
    subtitleEn: 'Deep emerald & warm gold architectural banner layout',
  },
];

const ACADEMIC_TEMPLATES: TemplateOption[] = [
  {
    id: 'academic_modern',
    nameBn: 'মডার্ন একাডেমিক (Modern Clean Blue)',
    nameEn: 'Modern Academic (Clean Blue)',
    subtitleBn: 'আধুনিক ও পরিচ্ছন্ন প্রফেশনাল স্কুল/একাডেমি ডিজাইন',
    subtitleEn: 'Clean navy & royal blue geometric institutional layout',
  },
  {
    id: 'academic_vibrant',
    nameBn: 'ভাইব্র্যান্ট ক্যাম্পাস (Vibrant Indigo & Amber)',
    nameEn: 'Vibrant Campus (Indigo & Amber)',
    subtitleBn: 'আকর্ষণীয় ফুল-ব্যানার ও প্রাণবন্ত আধুনিক ক্যাম্পাস ডিজাইন',
    subtitleEn: 'Full-width indigo-sky hero with floating stat & result bar',
  },
];

const TemplateWireframePreview: React.FC<{ preset: PublicSiteThemePreset }> = ({ preset }) => {
  if (preset === 'madrasah_classic') {
    return (
      <div className="relative h-32 w-full rounded-2xl overflow-hidden border border-slate-200 bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 p-3 flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-[#1E3A8A]" />
            <span className="h-2 w-16 rounded bg-[#1E3A8A]/80" />
          </div>
          <span className="h-4 w-12 rounded-full bg-[#2563EB]" />
        </div>
        <div className="grid grid-cols-12 gap-2.5 items-center">
          <div className="col-span-7 space-y-1.5">
            <div className="h-2.5 w-4/5 rounded bg-[#0F172A]" />
            <div className="h-1.5 w-3/4 rounded bg-slate-400/70" />
            <div className="flex gap-1.5 pt-1">
              <span className="h-4 w-12 rounded-md bg-[#2563EB]" />
              <span className="h-4 w-10 rounded-md bg-white border border-slate-200" />
            </div>
            <div className="grid grid-cols-3 gap-1 pt-1">
              <span className="h-4 rounded bg-white border border-slate-200" />
              <span className="h-4 rounded bg-white border border-slate-200" />
              <span className="h-4 rounded bg-white border border-slate-200" />
            </div>
          </div>
          <div className="col-span-5 h-20 rounded-xl bg-gradient-to-br from-[#1E3A8A] via-[#2563EB] to-[#059669] relative overflow-hidden p-2 flex flex-col justify-end">
            <svg
              aria-hidden="true"
              viewBox="0 0 80 80"
              className="absolute inset-0 w-full h-full opacity-25 text-white"
            >
              <path
                d="M40 8 C58 22 68 42 68 76 L12 76 C12 42 22 22 40 8 Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              />
            </svg>
            <div className="relative z-10 h-1.5 w-10 rounded bg-emerald-200/90" />
            <div className="relative z-10 h-2 w-14 rounded bg-white/90 mt-1" />
          </div>
        </div>
      </div>
    );
  }

  if (preset === 'madrasah_noor') {
    return (
      <div className="relative h-32 w-full rounded-2xl overflow-hidden border border-emerald-900/20 bg-[#FAFAF7] flex flex-col">
        <div className="relative flex-1 bg-gradient-to-br from-[#064E3B] via-[#065F46] to-[#047857] p-3 flex flex-col items-center justify-center text-center overflow-hidden">
          <svg
            aria-hidden="true"
            viewBox="0 0 120 80"
            className="absolute inset-0 w-full h-full opacity-15 text-amber-300"
          >
            <polygon points="60,8 70,30 92,40 70,50 60,72 50,50 28,40 50,30" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <rect x="44" y="24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.2" />
          </svg>
          <span className="relative z-10 h-1.5 w-14 rounded-full bg-amber-400/90 mb-1.5" />
          <span className="relative z-10 h-2.5 w-32 rounded bg-white/95" />
          <span className="relative z-10 h-1.5 w-24 rounded bg-emerald-100/80 mt-1.5" />
          <div className="relative z-10 flex gap-1.5 mt-2">
            <span className="h-4 w-14 rounded-md bg-[#D97706]" />
            <span className="h-4 w-12 rounded-md bg-white/15 border border-white/25" />
          </div>
        </div>
        <div className="px-4 -mt-3 pb-2 relative z-10">
          <div className="grid grid-cols-3 gap-1.5 p-1.5 rounded-xl bg-white/95 border border-amber-200/80 shadow-sm">
            <div className="h-4 rounded bg-emerald-50 border border-emerald-100" />
            <div className="h-4 rounded bg-amber-50 border border-amber-100" />
            <div className="h-4 rounded bg-emerald-50 border border-emerald-100" />
          </div>
        </div>
      </div>
    );
  }

  if (preset === 'academic_modern') {
    return (
      <div
        className="relative h-32 w-full rounded-2xl overflow-hidden border border-slate-200 bg-[#F8FAFC] p-3 flex flex-col justify-between"
        style={{
          backgroundImage: 'radial-gradient(rgba(37,99,235,0.14) 1px, transparent 1px)',
          backgroundSize: '12px 12px',
        }}
      >
        <div className="flex items-center justify-between bg-white/90 px-2 py-1 rounded-lg border border-slate-200/80">
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-md bg-[#0F172A]" />
            <span className="h-2 w-14 rounded bg-[#0F172A]/85" />
          </div>
          <span className="h-3.5 w-10 rounded bg-[#2563EB]" />
        </div>
        <div className="grid grid-cols-12 gap-2.5 items-stretch">
          <div className="col-span-7 space-y-1.5 flex flex-col justify-center">
            <div className="h-2.5 w-4/5 rounded bg-[#0F172A]" />
            <div className="h-1.5 w-3/4 rounded bg-slate-400" />
            <div className="flex gap-1.5 pt-1">
              <span className="h-4 w-14 rounded bg-[#0284C7]" />
              <span className="h-4 w-10 rounded bg-white border border-slate-300" />
            </div>
          </div>
          <div className="col-span-5 rounded-xl bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0284C7] p-2 flex flex-col justify-between">
            <div className="flex justify-between">
              <span className="h-2 w-8 rounded bg-sky-300/90" />
              <span className="h-2 w-4 rounded bg-white/30" />
            </div>
            <div className="grid grid-cols-2 gap-1">
              <span className="h-5 rounded bg-white/15" />
              <span className="h-5 rounded bg-white/15" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-32 w-full rounded-2xl overflow-hidden border border-indigo-200 bg-slate-50 flex flex-col">
      <div className="relative flex-1 bg-gradient-to-r from-[#312E81] via-[#2563EB] to-[#0EA5E9] p-3 flex flex-col items-center justify-center overflow-hidden">
        <span className="h-2 w-16 rounded-full bg-[#F59E0B] mb-1.5" />
        <span className="h-2.5 w-36 rounded bg-white" />
        <span className="h-1.5 w-24 rounded bg-sky-100/85 mt-1.5" />
        <div className="flex gap-1.5 mt-2">
          <span className="h-4 w-14 rounded-lg bg-[#F59E0B]" />
          <span className="h-4 w-12 rounded-lg bg-white/20 border border-white/30" />
        </div>
      </div>
      <div className="px-3 -mt-3 pb-2 relative z-10">
        <div className="grid grid-cols-12 gap-1.5 p-1.5 rounded-xl bg-white border border-indigo-100 shadow-sm">
          <div className="col-span-5 grid grid-cols-3 gap-1">
            <span className="h-5 rounded bg-indigo-50" />
            <span className="h-5 rounded bg-sky-50" />
            <span className="h-5 rounded bg-amber-50" />
          </div>
          <div className="col-span-7 h-5 rounded bg-slate-100 flex items-center justify-end px-1">
            <span className="h-3.5 w-10 rounded bg-[#2563EB]" />
          </div>
        </div>
      </div>
    </div>
  );
};

export const PublicSiteManager: React.FC<PublicSiteManagerProps> = ({
  madrasah,
  lang,
  activeYear,
  classesList,
  onApproved,
  onUpdated,
  onPendingCountChange,
  onBack,
  isPageMode = false,
}) => {
  const isBn = lang === 'bn';
  const isDark = madrasah?.theme === 'dark';
  const instType = madrasah?.institution_type || 'madrasah';
  const isMadrasah = instType === 'madrasah';
  const editorCopy = useMemo(() => getEditorCopy(instType, isBn), [instType, isBn]);
  const templates = isMadrasah ? MADRASAH_TEMPLATES : ACADEMIC_TEMPLATES;

  const [activeTab, setActiveTab] = useState<'design' | 'notices' | 'admissions'>('design');
  const [applications, setApplications] = useState<OnlineAdmissionRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'rejected' | 'all'>('pending');
  const [classesMap, setClassesMap] = useState<Record<string, string>>({});
  const [yearsMap, setYearsMap] = useState<Record<string, { year_name: string; status?: string }>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Dedicated Public Website Notice Board State (works independently of Parent Portal)
  const [websiteNotices, setWebsiteNotices] = useState<PublicSiteNoticeItem[]>(() =>
    extractPublicSiteNotices(madrasah?.config_json)
  );
  const [noticeTitle, setNoticeTitle] = useState<string>('');
  const [noticeMessage, setNoticeMessage] = useState<string>('');
  const [editingNoticeId, setEditingNoticeId] = useState<string | null>(null);
  const [savingNotice, setSavingNotice] = useState<boolean>(false);
  const [deletingNoticeId, setDeletingNoticeId] = useState<string | null>(null);
  const [confirmDeleteNoticeId, setConfirmDeleteNoticeId] = useState<string | null>(null);

  // Editable Public Website Content State (slug is strictly Super Admin only)
  const [siteForm, setSiteForm] = useState<PublicSiteFormState>(() =>
    extractPublicSiteForm(madrasah?.config_json, instType)
  );
  const [savingSiteInfo, setSavingSiteInfo] = useState<boolean>(false);
  const [savingThemeId, setSavingThemeId] = useState<PublicSiteThemePreset | null>(null);
  const [confirmResetSite, setConfirmResetSite] = useState<boolean>(false);
  const [showSeoGuide, setShowSeoGuide] = useState<boolean>(true);
  const [uploadingTarget, setUploadingTarget] = useState<'hero' | 'principal' | 'gallery' | null>(null);

  // Public Online Payment Confirmation Submissions (__PUBLIC_PAYMENT__ in messages table)
  const [publicPayments, setPublicPayments] = useState<PublicPaymentSubmissionRow[]>([]);
  const [loadingPublicPayments, setLoadingPublicPayments] = useState<boolean>(false);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<string | null>(null);
  const [copiedTrxId, setCopiedTrxId] = useState<string | null>(null);

  const fetchPublicPayments = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoadingPublicPayments(true);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const apiRes = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'list-public-payments',
          institutionId: madrasah.id,
        }),
      });
      if (apiRes.ok) {
        const apiJson = await apiRes.json().catch(() => null);
        if (Array.isArray(apiJson?.data)) {
          setPublicPayments(apiJson.data.map(parsePublicPaymentSubmissionRow));
          return;
        }
      }
      // Fallback: direct Supabase read
      const { data } = await supabase
        .from('messages')
        .select('id, institution_id, title, message, sender_name, created_at')
        .eq('institution_id', madrasah.id)
        .eq('class_name', '__PUBLIC_PAYMENT__')
        .order('created_at', { ascending: false })
        .limit(50);
      setPublicPayments((data || []).map(parsePublicPaymentSubmissionRow));
    } catch {
      // Non-fatal
    } finally {
      setLoadingPublicPayments(false);
    }
  }, [madrasah?.id]);

  const handleDeletePublicPayment = async (messageId: string) => {
    if (!madrasah?.id || !messageId) return;
    setDeletingPaymentId(messageId);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const apiRes = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'delete-public-payment',
          institutionId: madrasah.id,
          messageId,
        }),
      });
      if (!apiRes.ok) {
        const { error } = await supabase
          .from('messages')
          .delete()
          .eq('id', messageId)
          .eq('institution_id', madrasah.id)
          .eq('class_name', '__PUBLIC_PAYMENT__');
        if (error) throw error;
      }
      setPublicPayments((prev) => prev.filter((item) => item.id !== messageId));
      setConfirmDeletePaymentId(null);
      showNotice(
        isBn ? 'পেমেন্ট কনফার্মেশন মুছে ফেলা হয়েছে।' : 'Payment confirmation deleted.',
        'success'
      );
    } catch {
      showNotice(
        isBn ? 'পেমেন্ট তথ্য মুছে ফেলা যায়নি।' : 'Failed to delete payment confirmation.',
        'error'
      );
    } finally {
      setDeletingPaymentId(null);
    }
  };

  useEffect(() => {
    setSiteForm(extractPublicSiteForm(madrasah?.config_json, instType));
    setWebsiteNotices(extractPublicSiteNotices(madrasah?.config_json));
  }, [madrasah?.id, madrasah?.config_json, instType]);

  useEffect(() => {
    fetchPublicPayments();
  }, [fetchPublicPayments]);

  useEffect(() => {
    if (!madrasah?.id) return;
    let active = true;
    (async () => {
      try {
        // Primary: fetch via verified server endpoint so Super Admin & Child Branch RLS never blocks latest config
        const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
        const apiRes = await fetch('/api/branches', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'get-public-site-config',
            institutionId: madrasah.id,
          }),
        });
        if (apiRes.ok) {
          const apiJson = await apiRes.json().catch(() => null);
          if (active && apiJson?.config_json) {
            setSiteForm(extractPublicSiteForm(apiJson.config_json, instType));
            setWebsiteNotices(extractPublicSiteNotices(apiJson.config_json));
            return;
          }
        }
        // Fallback: direct Supabase read
        const { data } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle();
        if (active && data?.config_json) {
          setSiteForm(extractPublicSiteForm(data.config_json, instType));
          setWebsiteNotices(extractPublicSiteNotices(data.config_json));
        }
      } catch {
        // Fallback to prop config_json silently
      }
    })();
    return () => {
      active = false;
    };
  }, [madrasah?.id, instType]);

  const publicCode = useMemo(() => {
    if (!madrasah) return '';
    const configObj = parseConfigJson(madrasah.config_json);
    return String(
      configObj?.public_site?.slug ||
        madrasah.institute_code ||
        configObj?.institute_code ||
        madrasah.id ||
        ''
    ).trim();
  }, [madrasah]);

  const urlPrefix = isMadrasah ? 'm' : 's';

  const shareableUrl = useMemo(() => {
    if (!publicCode) return '';
    return `https://deenora.app/${urlPrefix}/${encodeURIComponent(publicCode)}`;
  }, [publicCode, urlPrefix]);

  const previewHref = useMemo(() => {
    if (!publicCode) return '#';
    return `/${urlPrefix}/${encodeURIComponent(publicCode)}`;
  }, [publicCode, urlPrefix]);

  const whatsappHref = useMemo(() => {
    if (!shareableUrl || !madrasah) return '#';
    const text = isBn
      ? `${madrasah.name}-এর অফিসিয়াল ওয়েবসাইট, নোটিশ, রেজাল্ট ও অনলাইন ভর্তির জন্য নিচের লিংকে ভিজিট করুন:\n${shareableUrl}`
      : `Visit ${madrasah.name}'s official portal for notices, results & online admission:\n${shareableUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }, [shareableUrl, madrasah, isBn]);

  const showNotice = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 3800);
  }, []);

  const syncPendingCount = useCallback(
    (rows: OnlineAdmissionRow[]) => {
      const pendingCount = rows.filter((r) => r.status === 'pending').length;
      onPendingCountChange?.(pendingCount);
    },
    [onPendingCountChange]
  );

  const fetchApplications = useCallback(async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [appsRes, clsRes, yearsRes] = await Promise.all([
        supabase
          .from('online_admissions')
          .select('*')
          .eq('institution_id', madrasah.id)
          .order('created_at', { ascending: false })
          .limit(150),
        classesList && classesList.length > 0
          ? Promise.resolve({ data: classesList, error: null })
          : supabase
              .from('classes')
              .select('id, class_name')
              .eq('institution_id', madrasah.id),
        supabase
          .from('academic_years')
          .select('id, year_name, status')
          .eq('institution_id', madrasah.id),
      ]);

      if (appsRes.error) throw appsRes.error;

      const list = (appsRes.data || []) as OnlineAdmissionRow[];
      setApplications(list);
      syncPendingCount(list);

      const map: Record<string, string> = {};
      (clsRes.data || []).forEach((c: any) => {
        map[c.id] = c.class_name;
      });
      setClassesMap(map);

      const yMap: Record<string, { year_name: string; status?: string }> = {};
      (yearsRes.data || []).forEach((y: any) => {
        yMap[y.id] = { year_name: y.year_name || '', status: y.status };
      });
      setYearsMap(yMap);
    } catch (err: any) {
      console.error('[PublicSiteManager] fetch error:', err);
      const raw = String(err?.message || '');
      if (/relation .*online_admissions.* does not exist|Could not find the table/i.test(raw)) {
        setErrorMsg(
          isBn
            ? 'ডাটাবেসে online_admissions টেবিল এখনো তৈরি করা হয়নি।'
            : 'The online_admissions table has not been created yet.'
        );
      } else {
        setErrorMsg(
          isBn
            ? 'অনলাইন আবেদন তালিকা লোড করতে সমস্যা হয়েছে।'
            : 'Failed to load online admissions.'
        );
      }
      setApplications([]);
      onPendingCountChange?.(0);
    } finally {
      setLoading(false);
    }
  }, [madrasah?.id, classesList, isBn, onPendingCountChange, syncPendingCount]);

  useEffect(() => {
    fetchApplications();
  }, [fetchApplications]);

  const pendingCount = useMemo(
    () => applications.filter((a) => a.status === 'pending').length,
    [applications]
  );
  const rejectedCount = useMemo(
    () => applications.filter((a) => a.status === 'rejected').length,
    [applications]
  );
  const filteredApplications = useMemo(() => {
    if (statusFilter === 'all') return applications;
    return applications.filter((a) => a.status === statusFilter);
  }, [applications, statusFilter]);

  const persistPublicSiteConfig = async (
    nextFields: PublicSiteFormState,
    successMessage: string,
    onlyTheme = false
  ) => {
    if (!madrasah?.id) return;
    if (onlyTheme) {
      setSavingThemeId(nextFields.theme_preset);
    } else {
      setSavingSiteInfo(true);
    }
    try {
      const fbCheck = validateOptionalHttpUrl(nextFields.facebook_url);
      if (!onlyTheme && !fbCheck.valid) {
        throw new Error(
          isBn
            ? 'ফেসবুক লিংকটি https:// দিয়ে শুরু হতে হবে।'
            : 'Facebook URL must start with http:// or https://'
        );
      }
      const ytCheck = validateOptionalHttpUrl(nextFields.youtube_url);
      if (!onlyTheme && !ytCheck.valid) {
        throw new Error(
          isBn
            ? 'ইউটিউব লিংকটি https:// দিয়ে শুরু হতে হবে।'
            : 'YouTube URL must start with http:// or https://'
        );
      }
      const mapCheck = validateOptionalHttpUrl(nextFields.map_url);
      if (!onlyTheme && !mapCheck.valid) {
        throw new Error(
          isBn
            ? 'গুগল ম্যাপ লিংকটি https:// দিয়ে শুরু হতে হবে।'
            : 'Google Maps URL must start with http:// or https://'
        );
      }

      const resolvedPreset = resolveThemePreset(nextFields.theme_preset, instType);

      const sanitizedForm: PublicSiteFormState = {
        theme_preset: resolvedPreset,
        admission_open: Boolean(nextFields.admission_open),
        admission_note: nextFields.admission_note.trim().slice(0, 240),
        hero_image_url: nextFields.hero_image_url.trim(),
        ticker_text: nextFields.ticker_text.trim().slice(0, 220),
        english_name: nextFields.english_name.trim().slice(0, 140),
        tagline: nextFields.tagline.trim().slice(0, 300),
        about: nextFields.about.trim().slice(0, 2500),
        established_year: nextFields.established_year.trim().slice(0, 30),
        office_hours: nextFields.office_hours.trim().slice(0, 120),
        principal_name: nextFields.principal_name.trim().slice(0, 120),
        principal_title: nextFields.principal_title.trim().slice(0, 120),
        principal_message: nextFields.principal_message.trim().slice(0, 1200),
        principal_photo_url: nextFields.principal_photo_url.trim(),
        gallery_urls: (nextFields.gallery_urls || [])
          .filter((u) => typeof u === 'string' && u.trim())
          .slice(0, MAX_GALLERY_PHOTOS),
        facebook_url: fbCheck.valid ? fbCheck.cleaned : '',
        youtube_url: ytCheck.valid ? ytCheck.cleaned : '',
        map_url: mapCheck.valid ? mapCheck.cleaned : '',
        show_student_count: Boolean(nextFields.show_student_count),
        show_teachers: Boolean(nextFields.show_teachers),
        result_search_mode: resolveResultSearchMode(nextFields.result_search_mode),
        online_payment: {
          enabled: Boolean(nextFields.online_payment?.enabled),
          title:
            (nextFields.online_payment?.title || '').trim().slice(0, 140) ||
            DEFAULT_ONLINE_PAYMENT_TITLE,
          instruction: (nextFields.online_payment?.instruction || '').trim().slice(0, 400),
          enable_trx_form: Boolean(nextFields.online_payment?.enable_trx_form),
          bkash_number: (nextFields.online_payment?.bkash_number || '').trim().slice(0, 30),
          bkash_type: normalizePaymentAccountType(nextFields.online_payment?.bkash_type),
          nagad_number: (nextFields.online_payment?.nagad_number || '').trim().slice(0, 30),
          nagad_type: normalizePaymentAccountType(nextFields.online_payment?.nagad_type),
          rocket_number: (nextFields.online_payment?.rocket_number || '').trim().slice(0, 30),
          rocket_type: normalizePaymentAccountType(nextFields.online_payment?.rocket_type),
          bank_details: (nextFields.online_payment?.bank_details || '').trim().slice(0, 600),
        },
      };

      const publicSitePatch: Record<string, any> = onlyTheme
        ? { theme_preset: resolvedPreset }
        : sanitizedForm;

      let savedConfig: Record<string, any> | null = null;

      // Primary: atomic server-side merge via /api/branches (works for Super Admin, Main Admin & Child Branch without RLS 0-row silent failures)
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const apiRes = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update-settings',
          institutionId: madrasah.id,
          public_site_patch: publicSitePatch,
        }),
      });
      const apiJson = await apiRes.json().catch(() => ({}));

      if (apiRes.ok && apiJson?.institution?.config_json) {
        savedConfig = parseConfigJson(apiJson.institution.config_json);
      } else if (apiRes.status === 403 || apiRes.status === 401) {
        throw new Error(
          apiJson?.error ||
            (isBn
              ? 'ওয়েবসাইট আপডেট করার অনুমতি নেই। পুনরায় লগইন করে চেষ্টা করুন।'
              : 'Permission denied to update website settings.')
        );
      } else {
        // Fallback: direct Supabase update WITH .select('id') row-count verification (never silently succeed on 0 rows)
        const { data: latestRow } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle();

        const latestConfig = parseConfigJson(latestRow?.config_json ?? madrasah.config_json);
        const latestPublicSite =
          latestConfig.public_site && typeof latestConfig.public_site === 'object'
            ? latestConfig.public_site
            : {};
        const preservedSlug = latestPublicSite.slug;
        const mergedPublicSite: Record<string, any> = {
          ...latestPublicSite,
          ...publicSitePatch,
        };
        if (preservedSlug !== undefined) {
          mergedPublicSite.slug = preservedSlug;
        } else {
          delete mergedPublicSite.slug;
        }

        const nextConfig = {
          ...latestConfig,
          public_site: mergedPublicSite,
        };

        const { data: updatedRows, error: updateErr } = await supabase
          .from('institutions')
          .update({ config_json: nextConfig })
          .eq('id', madrasah.id)
          .select('id, config_json');

        if (updateErr || !updatedRows || updatedRows.length === 0) {
          throw new Error(
            apiJson?.error ||
              updateErr?.message ||
              (isBn
                ? 'ওয়েবসাইটের তথ্য ডাটাবেসে সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।'
                : 'Failed to persist website settings to database.')
          );
        }
        savedConfig = parseConfigJson(updatedRows[0]?.config_json ?? nextConfig);
      }

      if (madrasah && typeof madrasah === 'object' && savedConfig) {
        (madrasah as any).config_json = savedConfig;
      }
      requestManager.invalidatePattern(`institution:${madrasah.id}`);
      if (onlyTheme) {
        setSiteForm((prev) => ({ ...prev, theme_preset: resolvedPreset }));
      } else {
        setSiteForm(sanitizedForm);
        setConfirmResetSite(false);
      }
      onUpdated?.();
      showNotice(successMessage, 'success');
    } catch (err: any) {
      console.error('[PublicSiteManager] Save website info error:', err);
      showNotice(
        err?.message ||
          (isBn ? 'ওয়েবসাইটের তথ্য সংরক্ষণ করা যায়নি।' : 'Failed to save website info.'),
        'error'
      );
    } finally {
      if (onlyTheme) {
        setSavingThemeId(null);
      } else {
        setSavingSiteInfo(false);
      }
    }
  };

  const handleSelectThemePreset = async (preset: PublicSiteThemePreset) => {
    if (savingThemeId || savingSiteInfo) return;
    if (siteForm.theme_preset === preset) return;
    const nextState: PublicSiteFormState = { ...siteForm, theme_preset: preset };
    setSiteForm(nextState);
    const matched = templates.find((t) => t.id === preset);
    await persistPublicSiteConfig(
      nextState,
      isBn
        ? `ডিজাইন আপডেট হয়েছে: ${matched?.nameBn || preset}`
        : `Design updated: ${matched?.nameEn || preset}`,
      true
    );
  };

  const handleSaveSiteInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistPublicSiteConfig(
      siteForm,
      isBn
        ? 'ওয়েবসাইটের তথ্য সফলভাবে সংরক্ষণ করা হয়েছে!'
        : 'Website information saved successfully!'
    );
  };

  const handleResetSiteInfo = async () => {
    await persistPublicSiteConfig(
      createDefaultForm(instType),
      isBn
        ? 'ওয়েবসাইটের কাস্টম তথ্য ও ছবি মুছে ডিফল্ট করা হয়েছে।'
        : 'Website content and photos reset to defaults.'
    );
  };

  const persistWebsiteNotices = async (
    nextNotices: PublicSiteNoticeItem[],
    successMessage: string
  ): Promise<boolean> => {
    if (!madrasah?.id) return false;
    try {
      const sanitizedNotices: PublicSiteNoticeItem[] = nextNotices
        .filter((n) => n && (n.title.trim() || n.message.trim()))
        .map((n) => ({
          id: n.id,
          title: n.title.trim().slice(0, 160),
          message: n.message.trim().slice(0, 2000),
          created_at: n.created_at || new Date().toISOString(),
        }))
        .slice(0, 25);

      let savedConfig: Record<string, any> | null = null;

      // Primary: atomic server-side merge via /api/branches
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const apiRes = await fetch('/api/branches', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update-settings',
          institutionId: madrasah.id,
          public_site_notices: sanitizedNotices,
        }),
      });
      const apiJson = await apiRes.json().catch(() => ({}));

      if (apiRes.ok && apiJson?.institution?.config_json) {
        savedConfig = parseConfigJson(apiJson.institution.config_json);
      } else if (apiRes.status === 403 || apiRes.status === 401) {
        throw new Error(
          apiJson?.error ||
            (isBn ? 'নোটিশ আপডেট করার অনুমতি নেই।' : 'Permission denied to update website notices.')
        );
      } else {
        const { data: latestRow } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle();

        const latestConfig = parseConfigJson(latestRow?.config_json ?? madrasah.config_json);
        const latestPublicSite =
          latestConfig.public_site && typeof latestConfig.public_site === 'object'
            ? latestConfig.public_site
            : {};

        const nextConfig = {
          ...latestConfig,
          public_site: {
            ...latestPublicSite,
            notices: sanitizedNotices,
          },
        };

        const { data: updatedRows, error: updateErr } = await supabase
          .from('institutions')
          .update({ config_json: nextConfig })
          .eq('id', madrasah.id)
          .select('id, config_json');

        if (updateErr || !updatedRows || updatedRows.length === 0) {
          throw new Error(
            apiJson?.error ||
              updateErr?.message ||
              (isBn ? 'ওয়েবসাইট নোটিশ সংরক্ষণ করা যায়নি।' : 'Failed to save website notice.')
          );
        }
        savedConfig = parseConfigJson(updatedRows[0]?.config_json ?? nextConfig);
      }

      if (madrasah && typeof madrasah === 'object' && savedConfig) {
        (madrasah as any).config_json = savedConfig;
      }
      requestManager.invalidatePattern(`institution:${madrasah.id}`);
      setWebsiteNotices(sanitizedNotices);
      onUpdated?.();
      showNotice(successMessage, 'success');
      return true;
    } catch (err: any) {
      console.error('[PublicSiteManager] Save website notices error:', err);
      showNotice(
        err?.message ||
          (isBn ? 'ওয়েবসাইট নোটিশ সংরক্ষণ করা যায়নি।' : 'Failed to save website notice.'),
        'error'
      );
      return false;
    }
  };

  const handleSaveWebsiteNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = noticeTitle.trim();
    const cleanMessage = noticeMessage.trim();
    if (cleanTitle.length < 2) {
      showNotice(
        isBn ? 'নোটিশের শিরোনাম লিখুন।' : 'Please enter a notice title.',
        'error'
      );
      return;
    }
    if (cleanMessage.length < 2) {
      showNotice(
        isBn ? 'নোটিশের বিস্তারিত বিবরণ লিখুন।' : 'Please enter the notice details.',
        'error'
      );
      return;
    }

    setSavingNotice(true);
    try {
      let nextNotices: PublicSiteNoticeItem[];
      let successMsg: string;
      if (editingNoticeId) {
        nextNotices = websiteNotices.map((item) =>
          item.id === editingNoticeId
            ? { ...item, title: cleanTitle, message: cleanMessage }
            : item
        );
        successMsg = isBn
          ? 'ওয়েবসাইটের নোটিশ সফলভাবে আপডেট করা হয়েছে!'
          : 'Website notice updated successfully!';
      } else {
        const newId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `notice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const newNotice: PublicSiteNoticeItem = {
          id: newId,
          title: cleanTitle,
          message: cleanMessage,
          created_at: new Date().toISOString(),
        };
        nextNotices = [newNotice, ...websiteNotices];
        successMsg = isBn
          ? 'নতুন নোটিশ পাবলিক ওয়েবসাইটে প্রকাশিত হয়েছে!'
          : 'New notice published to the public website!';
      }

      const ok = await persistWebsiteNotices(nextNotices, successMsg);
      if (ok) {
        setNoticeTitle('');
        setNoticeMessage('');
        setEditingNoticeId(null);
      }
    } finally {
      setSavingNotice(false);
    }
  };

  const handleStartEditNotice = (notice: PublicSiteNoticeItem) => {
    setEditingNoticeId(notice.id);
    setNoticeTitle(notice.title);
    setNoticeMessage(notice.message);
    setConfirmDeleteNoticeId(null);
  };

  const handleCancelEditNotice = () => {
    setEditingNoticeId(null);
    setNoticeTitle('');
    setNoticeMessage('');
  };

  const handleDeleteWebsiteNotice = async (noticeId: string) => {
    setDeletingNoticeId(noticeId);
    try {
      const nextNotices = websiteNotices.filter((n) => n.id !== noticeId);
      const ok = await persistWebsiteNotices(
        nextNotices,
        isBn ? 'নোটিশটি ওয়েবসাইট থেকে মুছে ফেলা হয়েছে।' : 'Notice deleted from website.'
      );
      if (ok) {
        if (editingNoticeId === noticeId) {
          handleCancelEditNotice();
        }
        setConfirmDeleteNoticeId(null);
      }
    } finally {
      setDeletingNoticeId(null);
    }
  };

  const handleUploadHeroImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotice(isBn ? 'শুধুমাত্র ছবি ফাইল নির্বাচন করুন।' : 'Please select an image file.', 'error');
      return;
    }
    setUploadingTarget('hero');
    try {
      const { dataUrl, sizeKB } = await compressImage(file, 900, 75 * 1024);
      setSiteForm((prev) => ({ ...prev, hero_image_url: dataUrl }));
      showNotice(
        isBn
          ? `হিরো ছবি প্রস্তুত (${toBnDigit(sizeKB)} KB) — সংরক্ষণ করুন বাটনে চাপ দিন`
          : `Hero photo ready (${sizeKB} KB) — click Save`,
        'success'
      );
    } catch (err: any) {
      showNotice(err?.message || (isBn ? 'ছবি আপলোড করা যায়নি।' : 'Image compression failed.'), 'error');
    } finally {
      setUploadingTarget(null);
    }
  };

  const handleUploadPrincipalPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotice(isBn ? 'শুধুমাত্র ছবি ফাইল নির্বাচন করুন।' : 'Please select an image file.', 'error');
      return;
    }
    setUploadingTarget('principal');
    try {
      const { dataUrl, sizeKB } = await compressImage(file, 600, 65 * 1024);
      setSiteForm((prev) => ({ ...prev, principal_photo_url: dataUrl }));
      showNotice(
        isBn
          ? `${editorCopy.principalPhotoToast} (${toBnDigit(sizeKB)} KB) — সংরক্ষণ করুন বাটনে চাপ দিন`
          : `${editorCopy.principalPhotoToast} (${sizeKB} KB) — click Save`,
        'success'
      );
    } catch (err: any) {
      showNotice(err?.message || (isBn ? 'ছবি আপলোড করা যায়নি।' : 'Image compression failed.'), 'error');
    } finally {
      setUploadingTarget(null);
    }
  };

  const handleUploadGalleryPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, MAX_GALLERY_PHOTOS - siteForm.gallery_urls.length);
    if (remainingSlots <= 0) {
      showNotice(
        isBn
          ? `সর্বোচ্চ ${toBnDigit(MAX_GALLERY_PHOTOS)}টি গ্যালারি ছবি যোগ করা যাবে।`
          : `Maximum ${MAX_GALLERY_PHOTOS} gallery photos allowed.`,
        'error'
      );
      return;
    }

    setUploadingTarget('gallery');
    try {
      const selected = files.filter((f) => f.type.startsWith('image/')).slice(0, remainingSlots);
      if (selected.length === 0) {
        throw new Error(isBn ? 'সঠিক ছবি ফাইল নির্বাচন করুন।' : 'Select valid image files.');
      }
      const compressed: string[] = [];
      for (const file of selected) {
        const { dataUrl } = await compressImage(file, 900, 60 * 1024);
        compressed.push(dataUrl);
      }
      setSiteForm((prev) => ({
        ...prev,
        gallery_urls: [...prev.gallery_urls, ...compressed].slice(0, MAX_GALLERY_PHOTOS),
      }));
      showNotice(
        isBn
          ? `${toBnDigit(compressed.length)}টি গ্যালারি ছবি যুক্ত হয়েছে — সংরক্ষণ করুন বাটনে চাপ দিন`
          : `Added ${compressed.length} gallery photo(s) — click Save`,
        'success'
      );
    } catch (err: any) {
      showNotice(err?.message || (isBn ? 'গ্যালারি ছবি প্রসেস করা যায়নি।' : 'Failed to process gallery image.'), 'error');
    } finally {
      setUploadingTarget(null);
    }
  };

  const handleCopyLink = async () => {
    if (!shareableUrl) return;
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showNotice(isBn ? 'লিংক কপি করা যায়নি।' : 'Could not copy link.', 'error');
    }
  };

  const getNextAvailableRoll = async (classId: string): Promise<number> => {
    const { data: maxRow } = await supabase
      .from('students')
      .select('roll')
      .eq('class_id', classId)
      .not('roll', 'is', null)
      .order('roll', { ascending: false })
      .limit(1)
      .maybeSingle();

    return (Number(maxRow?.roll) || 0) + 1;
  };

  const handleApprove = async (app: OnlineAdmissionRow) => {
    if (!madrasah?.id) return;
    setProcessingId(app.id);
    setConfirmRejectId(null);

    try {
      const requestedYearId = extractAdmissionSessionId(app);
      const targetYearId =
        requestedYearId ||
        activeYear?.id ||
        (madrasah.config_json as any)?.active_academic_year_id ||
        null;
      const validYearId = targetYearId && isValidUUID(targetYearId) ? targetYearId : null;

      let nextRoll = await getNextAvailableRoll(app.class_id);

      const extraFields: Record<string, any> = {};
      if (app.father_name) extraFields.father_name = app.father_name;
      if (app.previous_institution) extraFields.previous_institution = app.previous_institution;
      if (app.gender) extraFields.gender = app.gender;

      const packedNotes =
        Object.keys(extraFields).length > 0 ? packStudentNotesWithExtra('', extraFields) : null;

      const englishName = (app.name_en || app.student_name_en || '').trim() || null;
      const resolvedMotherName = extractAdmissionMotherName(app);

      const basePayload: Record<string, any> = {
        institution_id: madrasah.id,
        class_id: app.class_id,
        academic_year_id: validYearId,
        student_name: app.student_name.trim(),
        name_en: englishName,
        guardian_name: (
          app.guardian_name ||
          app.father_name ||
          resolvedMotherName ||
          app.student_name
        ).trim(),
        father_name: app.father_name?.trim() || null,
        mother_name: resolvedMotherName || null,
        gender: app.gender || null,
        guardian_phone: app.guardian_phone.trim(),
        date_of_birth: app.date_of_birth || null,
        address: app.address?.trim() || null,
        previous_institution: app.previous_institution?.trim() || null,
        photo_url: app.photo_url || null,
        roll: nextRoll,
        notes: packedNotes,
        is_active: true,
      };

      let attemptPayload = { ...basePayload };
      let insertSuccess = false;
      let insertedStudentId = '';
      let lastError: any = null;

      for (let attempt = 0; attempt < 6; attempt++) {
        const { data: insertedRow, error: insErr } = await supabase
          .from('students')
          .insert(attemptPayload)
          .select('id')
          .maybeSingle();
        if (!insErr) {
          insertSuccess = true;
          insertedStudentId = insertedRow?.id || '';
          break;
        }
        lastError = insErr;
        const msg = String(insErr.message || '');

        // Roll conflict (students_class_id_roll_key / 23505): recompute next roll and retry
        if (
          insErr.code === '23505' ||
          msg.includes('students_class_id_roll_key') ||
          msg.includes('duplicate key')
        ) {
          nextRoll = Math.max(nextRoll + 1, await getNextAvailableRoll(app.class_id));
          attemptPayload.roll = nextRoll;
          continue;
        }

        // Foreign key violation on academic_year_id
        if (attemptPayload.academic_year_id && (insErr.code === '23503' || msg.includes('foreign key'))) {
          attemptPayload.academic_year_id = null;
          continue;
        }

        // Missing optional column in students table
        if (
          insErr.code === 'PGRST204' ||
          insErr.code === '42703' ||
          /column .* does not exist|Could not find the .* column/i.test(msg)
        ) {
          const missingCol =
            msg.match(/column ['"]?([a-zA-Z0-9_]+)['"]?/)?.[1] ||
            msg.match(/Could not find the '([a-zA-Z0-9_]+)' column/)?.[1];
          if (missingCol && Object.prototype.hasOwnProperty.call(attemptPayload, missingCol)) {
            delete attemptPayload[missingCol];
            continue;
          }
          delete attemptPayload.father_name;
          delete attemptPayload.mother_name;
          delete attemptPayload.previous_institution;
          continue;
        }

        break;
      }

      if (!insertSuccess) {
        throw lastError || new Error('Failed to insert student');
      }

      // Mark online admission as approved (scoped to institution_id)
      const { error: updateErr } = await supabase
        .from('online_admissions')
        .update({ status: 'approved' })
        .eq('id', app.id)
        .eq('institution_id', madrasah.id);

      if (updateErr) throw updateErr;

      // Invalidate student & dashboard caches
      requestManager.invalidatePattern('fetch:students:');
      requestManager.invalidatePattern('v6_students:');
      requestManager.invalidatePattern('students');
      requestManager.invalidatePattern(`academic_years:${madrasah.id}`);
      requestManager.invalidatePattern(`stats:${madrasah.id}`);
      requestManager.invalidatePattern('dashboard_');

      setApplications((prev) => {
        const next = prev.map((item) =>
          item.id === app.id ? { ...item, status: 'approved' as const } : item
        );
        syncPendingCount(next);
        return next;
      });

      const clsLabel = classesMap[app.class_id] || '';
      const sessionName = validYearId ? yearsMap[validYearId]?.year_name || '' : '';

      // Non-blocking Auto Admission SMS when online admission is approved
      void sendAutoAdmissionSms({
        madrasah,
        student: {
          id: insertedStudentId,
          institution_id: madrasah.id,
          class_id: app.class_id,
          student_name: attemptPayload.student_name,
          guardian_name: attemptPayload.guardian_name,
          guardian_phone: attemptPayload.guardian_phone,
          roll: attemptPayload.roll ?? nextRoll,
        },
        studentName: attemptPayload.student_name,
        phone: attemptPayload.guardian_phone,
        className: clsLabel,
        roll: attemptPayload.roll ?? nextRoll,
        guardianName: attemptPayload.guardian_name,
      });

      showNotice(
        isBn
          ? `${app.student_name}-কে ${sessionName ? `${sessionName} সেশনে ` : ''}${clsLabel ? `${clsLabel} শ্রেণিতে ` : ''}রোল ${toBnDigit(attemptPayload.roll ?? nextRoll)} হিসেবে ভর্তি করা হয়েছে!`
          : `Admitted ${app.student_name}${sessionName ? ` (${sessionName})` : ''}${clsLabel ? ` to ${clsLabel}` : ''} with Roll #${attemptPayload.roll ?? nextRoll}.`
      );
      onApproved?.(app.class_id);
    } catch (err: any) {
      console.error('[PublicSiteManager] Approve error:', err);
      showNotice(
        err?.message ||
          (isBn ? 'ভর্তি অ্যাপ্রুভ করতে সমস্যা হয়েছে।' : 'Failed to approve application.'),
        'error'
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (app: OnlineAdmissionRow) => {
    if (!madrasah?.id) return;
    setProcessingId(app.id);
    setConfirmDeleteId(null);
    try {
      const { error } = await supabase
        .from('online_admissions')
        .update({ status: 'rejected' })
        .eq('id', app.id)
        .eq('institution_id', madrasah.id);

      if (error) throw error;

      setApplications((prev) => {
        const next = prev.map((item) =>
          item.id === app.id ? { ...item, status: 'rejected' as const } : item
        );
        syncPendingCount(next);
        return next;
      });
      setConfirmRejectId(null);
      showNotice(
        isBn
          ? `${app.student_name}-এর আবেদন বাতিল করা হয়েছে।`
          : `Rejected application for ${app.student_name}.`
      );
    } catch (err: any) {
      console.error('[PublicSiteManager] Reject error:', err);
      showNotice(
        isBn ? 'আবেদন বাতিল করতে সমস্যা হয়েছে।' : 'Failed to reject application.',
        'error'
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteApplication = async (app: OnlineAdmissionRow) => {
    if (!madrasah?.id) return;
    setProcessingId(app.id);
    setConfirmRejectId(null);
    try {
      const { error } = await supabase
        .from('online_admissions')
        .delete()
        .eq('id', app.id)
        .eq('institution_id', madrasah.id);

      if (error) throw error;

      setApplications((prev) => {
        const next = prev.filter((item) => item.id !== app.id);
        syncPendingCount(next);
        return next;
      });
      setConfirmDeleteId(null);
      showNotice(
        isBn
          ? `${app.student_name}-এর আবেদন স্থায়ীভাবে মুছে ফেলা হয়েছে।`
          : `Permanently deleted application for ${app.student_name}.`
      );
    } catch (err: any) {
      console.error('[PublicSiteManager] Delete error:', err);
      showNotice(
        isBn ? 'আবেদনটি মুছে ফেলা যায়নি।' : 'Failed to delete application.',
        'error'
      );
    } finally {
      setProcessingId(null);
    }
  };

  if (!madrasah) return null;

  const inputBaseClass = `w-full min-w-0 h-11 px-3 sm:px-3.5 rounded-xl border text-sm font-bold outline-none focus:ring-2 focus:ring-[#2563EB] transition-all ${
    isDark
      ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
      : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white placeholder:text-slate-400'
  }`;

  const textareaBaseClass = `w-full min-w-0 p-3 sm:p-3.5 rounded-xl border text-sm font-medium leading-relaxed outline-none focus:ring-2 focus:ring-[#2563EB] transition-all resize-y ${
    isDark
      ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
      : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white placeholder:text-slate-400'
  }`;

  return (
    <div
      className={`${
        isPageMode ? 'w-full max-w-7xl mx-auto px-0 sm:px-2 lg:px-4 pb-6 sm:pb-12 pt-0 sm:pt-2' : 'w-full'
      } space-y-4 sm:space-y-6 font-noto overflow-x-hidden ${isDark ? 'text-white' : 'text-slate-900'}`}
    >
      {/* Top Studio Header */}
      <div
        className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border shadow-sm space-y-3.5 sm:space-y-4 ${
          isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
          <div className="flex items-start sm:items-center gap-2.5 sm:gap-3.5 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={isBn ? 'ফিরে যান' : 'Back'}
                className={`w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full flex items-center justify-center transition-colors shadow-xs border touch-manipulation cursor-pointer mt-0.5 sm:mt-0 ${
                  isDark
                    ? 'bg-slate-800 text-slate-300 hover:text-white border-slate-700'
                    : 'bg-white text-slate-600 hover:text-slate-900 border-slate-200'
                }`}
              >
                <ArrowLeft size={18} className="sm:w-5 sm:h-5" />
              </button>
            )}
            <div className="w-10 h-10 sm:w-12 sm:h-12 bg-[#2563EB] text-white rounded-xl sm:rounded-2xl flex items-center justify-center shadow-lg shadow-blue-600/20 shrink-0">
              <Globe size={20} className="sm:w-[22px] sm:h-[22px]" />
            </div>
            <div className="min-w-0 flex-1">
              <h1
                className={`text-[15px] sm:text-lg md:text-xl font-black leading-snug break-words ${
                  isDark ? 'text-white' : 'text-[#1E3A8A]'
                }`}
              >
                {isBn ? 'পাবলিক ওয়েবসাইট ও অনলাইন আবেদন' : 'Public Website & Online Admissions'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                <span className="truncate max-w-full">{madrasah.name}</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="font-mono text-[10.5px] sm:text-xs text-[#2563EB] dark:text-blue-400 break-all sm:truncate">
                  {shareableUrl.replace(/^https?:\/\//, '')}
                </span>
              </div>
            </div>
          </div>

          {/* Direct Action Buttons */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            <a
              href={previewHref}
              target="_blank"
              rel="noopener noreferrer"
              className="col-span-2 sm:col-span-1 h-10 px-3.5 sm:px-4 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap"
            >
              <ExternalLink size={14} className="shrink-0" />
              <span>{isBn ? 'ভিজিট করুন' : 'Visit Site'}</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLink}
              className={`h-10 px-3 sm:px-4 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                copied
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : isDark
                    ? 'bg-slate-800 border-slate-700 text-blue-300 hover:bg-slate-700'
                    : 'bg-slate-50 border-slate-200 text-[#1E3A8A] hover:bg-blue-50'
              }`}
            >
              {copied ? <Check size={14} className="shrink-0" /> : <Copy size={14} className="shrink-0" />}
              <span className="truncate">{copied ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'লিংক কপি' : 'Copy Link'}</span>
            </button>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-3 sm:px-4 rounded-xl bg-[#059669] hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Share2 size={14} className="shrink-0" />
              <span className="truncate">{isBn ? 'WhatsApp শেয়ার' : 'WhatsApp'}</span>
            </a>
          </div>
        </div>

        {/* Clean Top Navigation Tabs */}
        <div
          className={`grid grid-cols-3 sm:inline-flex items-stretch sm:items-center gap-1 p-1 rounded-2xl border w-full sm:w-fit ${
            isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100/90 border-slate-200/80'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('design')}
            className={`min-w-0 py-2 sm:py-0 sm:h-10 px-1.5 sm:px-5 rounded-xl text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer leading-tight text-center ${
              activeTab === 'design'
                ? isDark
                  ? 'bg-slate-800 text-blue-400 shadow-sm'
                  : 'bg-white text-[#1E3A8A] shadow-sm'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Palette size={15} className="shrink-0" />
            <span className="sm:whitespace-nowrap">{isBn ? 'ডিজাইন ও তথ্য' : 'Design'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notices')}
            className={`relative min-w-0 py-2 sm:py-0 sm:h-10 px-1.5 sm:px-5 rounded-xl text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer leading-tight text-center ${
              activeTab === 'notices'
                ? isDark
                  ? 'bg-slate-800 text-blue-400 shadow-sm'
                  : 'bg-white text-[#1E3A8A] shadow-sm'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <span className="inline-flex items-center gap-1">
              <Bell size={15} className="shrink-0" />
              {websiteNotices.length > 0 && (
                <span
                  className={`sm:hidden px-1.5 py-0.5 rounded-full text-[9px] font-black tabular-nums leading-none ${
                    activeTab === 'notices'
                      ? 'bg-[#2563EB] text-white'
                      : isDark
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {isBn ? toBnDigit(websiteNotices.length) : websiteNotices.length}
                </span>
              )}
            </span>
            <span className="sm:whitespace-nowrap">{isBn ? 'নোটিশ বোর্ড' : 'Notices'}</span>
            {websiteNotices.length > 0 && (
              <span
                className={`hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums leading-none ${
                  activeTab === 'notices'
                    ? 'bg-[#2563EB] text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300'
                      : 'bg-slate-200 text-slate-700'
                }`}
              >
                {isBn ? toBnDigit(websiteNotices.length) : websiteNotices.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('admissions')}
            className={`relative min-w-0 py-2 sm:py-0 sm:h-10 px-1.5 sm:px-5 rounded-xl text-[11px] sm:text-sm font-black flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer leading-tight text-center ${
              activeTab === 'admissions'
                ? isDark
                  ? 'bg-slate-800 text-blue-400 shadow-sm'
                  : 'bg-white text-[#1E3A8A] shadow-sm'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <span className="inline-flex items-center gap-1">
              <Users size={15} className="shrink-0" />
              {pendingCount > 0 && (
                <span className="sm:hidden px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[9px] font-black tabular-nums leading-none">
                  {isBn ? toBnDigit(pendingCount) : pendingCount}
                </span>
              )}
            </span>
            <span className="sm:whitespace-nowrap">
              <span className="sm:hidden">{isBn ? 'ভর্তি আবেদন' : 'Admissions'}</span>
              <span className="hidden sm:inline">{isBn ? 'অনলাইন ভর্তি আবেদন' : 'Online Admissions'}</span>
            </span>
            {pendingCount > 0 && (
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black tabular-nums leading-none">
                {isBn ? toBnDigit(pendingCount) : pendingCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Live Toast Feedback */}
      {feedback && (
        <div
          className={`p-3 sm:p-4 rounded-2xl border flex items-start sm:items-center gap-2.5 text-xs sm:text-sm font-bold animate-in fade-in duration-200 ${
            feedback.type === 'success'
              ? isDark
                ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isDark
                ? 'bg-rose-950/40 border-rose-800 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={18} className="shrink-0 text-emerald-500 mt-0.5 sm:mt-0" />
          ) : (
            <AlertCircle size={18} className="shrink-0 text-rose-500 mt-0.5 sm:mt-0" />
          )}
          <span className="min-w-0 break-words">{feedback.message}</span>
        </div>
      )}

      {/* TAB 1: DESIGN & CONTENT */}
      {activeTab === 'design' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Customer Google Search Ranking Tips Card */}
          <section
            className={`rounded-2xl sm:rounded-3xl border overflow-hidden transition-all ${
              isDark
                ? 'bg-emerald-950/25 border-emerald-800/60'
                : 'bg-gradient-to-br from-emerald-50/80 via-white to-blue-50/70 border-emerald-200/80 shadow-xs'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowSeoGuide((prev) => !prev)}
              className="w-full px-3.5 sm:px-5 md:px-6 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isDark ? 'bg-emerald-500/20 text-emerald-300' : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  <Search size={18} />
                </div>
                <div className="min-w-0">
                  <h2 className={`text-sm sm:text-base font-black leading-snug ${isDark ? 'text-emerald-200' : 'text-emerald-950'}`}>
                    {isBn
                      ? 'গুগলে দ্রুত ১ নম্বরে আসার ৪টি সহজ নিয়ম'
                      : '4 Simple Tips to Rank #1 on Google Search'}
                  </h2>
                  <p className={`text-[11px] font-medium mt-0.5 ${isDark ? 'text-emerald-300/80' : 'text-emerald-800/80'}`}>
                    {isBn
                      ? 'এই ৪টি ধাপ সম্পন্ন করলে গুগলে আপনার প্রতিষ্ঠানের নাম সার্চ দিলেই ওয়েবসাইট দ্রুত খুঁজে পাওয়া যাবে'
                      : 'Complete these 4 steps so parents can easily find your website on Google'}
                  </p>
                </div>
              </div>
              <span
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  isDark ? 'bg-slate-800 text-emerald-300' : 'bg-white border border-emerald-200 text-emerald-700'
                }`}
              >
                {showSeoGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </span>
            </button>

            {showSeoGuide && (
              <div className="px-3.5 sm:px-5 md:px-6 pb-4 sm:pb-5 pt-1">
                <ol className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                  {[
                    isBn ? (
                      <>
                        বাংলা নামের পাশাপাশি <strong>প্রতিষ্ঠানের ইংরেজি নাম (English Name)</strong> এবং ঠিকানায়{' '}
                        <strong>থানা/উপজেলা ও জেলার নাম</strong> স্পষ্টভাবে লিখুন।
                      </>
                    ) : (
                      <>
                        Add your <strong>Institution English Name</strong> alongside the Bengali name and clearly include{' '}
                        <strong>Upazila/Thana &amp; District</strong> in your address.
                      </>
                    ),
                    isBn ? (
                      <>
                        প্রতিষ্ঠানের পরিষ্কার <strong>লোগো</strong> এবং <strong>পরিচিতি (About)</strong> ঘরে ২–৩ লাইনে
                        বিভাগসমূহ (যেমন: নূরানী, হিফজ, কিতাব বা প্লে–দশম) লিখুন।
                      </>
                    ) : (
                      <>
                        Upload a clear <strong>Logo</strong> and write 2–3 lines in <strong>About</strong> mentioning your
                        departments/classes (e.g., Noorani, Hifz, Kitab or Play–Class 10).
                      </>
                    ),
                    isBn ? (
                      <>
                        ওয়েবসাইট সেটিংসে আপনার প্রতিষ্ঠানের <strong>Facebook Page লিংক</strong> ও{' '}
                        <strong>Google Map লিংক</strong> যুক্ত করুন।
                      </>
                    ) : (
                      <>
                        Add your official <strong>Facebook Page URL</strong> and <strong>Google Maps link</strong> in the
                        website settings below.
                      </>
                    ),
                    isBn ? (
                      <>
                        আপনার এই পাবলিক ওয়েবসাইটের লিংকটি কপি করে আপনাদের{' '}
                        <strong>Facebook Page-এর About/Website ঘরে</strong> এবং{' '}
                        <strong>Google Maps (Google Business Profile)</strong>-এ বসিয়ে দিন।
                      </>
                    ) : (
                      <>
                        Copy your public website link above and paste it into your{' '}
                        <strong>Facebook Page About/Website section</strong> and{' '}
                        <strong>Google Maps (Google Business Profile)</strong>.
                      </>
                    ),
                  ].map((stepNode, idx) => (
                    <li
                      key={idx}
                      className={`p-3 rounded-2xl border flex items-start gap-2.5 text-xs leading-relaxed ${
                        isDark
                          ? 'bg-slate-900/70 border-emerald-900/60 text-slate-200'
                          : 'bg-white/90 border-emerald-100 text-slate-700'
                      }`}
                    >
                      <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        {isBn ? toBnDigit(idx + 1) : idx + 1}
                      </span>
                      <span className="font-medium">{stepNode}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          {/* Visual 2-Design Template Picker */}
          <section
            className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-3.5 sm:space-y-4 ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                <div
                  className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0 ${
                    isDark ? 'bg-blue-500/15 text-blue-400' : 'bg-blue-50 text-[#2563EB]'
                  }`}
                >
                  <Layout size={18} className="sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <h2
                    className={`text-sm sm:text-base font-black leading-snug ${
                      isDark ? 'text-white' : 'text-[#1E3A8A]'
                    }`}
                  >
                    {isBn ? 'ওয়েবসাইট ডিজাইন টেমপ্লেট নির্বাচন করুন' : 'Choose Website Design Template'}
                  </h2>
                  <p className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {isBn
                      ? 'যেকোনো একটি ডিজাইনে ক্লিক করলেই সাথে সাথে আপনার পাবলিক ওয়েবসাইটে লাইভ হয়ে যাবে'
                      : 'Click any template to apply it live to your public website immediately'}
                  </p>
                </div>
              </div>
              <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 pl-11 sm:pl-0 shrink-0">
                {isMadrasah
                  ? isBn
                    ? 'মাদ্রাসা স্পেশাল ২টি ডিজাইন'
                    : '2 Dedicated Madrasah Designs'
                  : isBn
                    ? 'একাডেমিক স্পেশাল ২টি ডিজাইন'
                    : '2 Dedicated Academic Designs'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              {templates.map((tpl) => {
                const isSelected = siteForm.theme_preset === tpl.id;
                const isSavingThis = savingThemeId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={Boolean(savingThemeId) || savingSiteInfo}
                    onClick={() => handleSelectThemePreset(tpl.id)}
                    className={`text-left p-3 sm:p-4 rounded-2xl sm:rounded-3xl border-2 transition-all cursor-pointer space-y-3 group disabled:opacity-70 w-full min-w-0 ${
                      isSelected
                        ? isDark
                          ? 'border-[#2563EB] bg-blue-950/25 ring-2 ring-[#2563EB]/30'
                          : 'border-[#2563EB] bg-blue-50/40 ring-2 ring-[#2563EB]/20 shadow-sm'
                        : isDark
                          ? 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                          : 'border-slate-200 bg-slate-50/50 hover:border-blue-300 hover:bg-white'
                    }`}
                  >
                    <TemplateWireframePreview preset={tpl.id} />
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div
                          className={`text-[13px] sm:text-[15px] font-black leading-snug break-words ${
                            isDark ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {isBn ? tpl.nameBn : tpl.nameEn}
                        </div>
                        <p className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                          {isBn ? tpl.subtitleBn : tpl.subtitleEn}
                        </p>
                      </div>
                      <div className="shrink-0 self-start">
                        {isSavingThis ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#2563EB] text-white text-[11px] font-black whitespace-nowrap">
                            <Loader2 size={12} className="animate-spin" />
                            <span>{isBn ? 'সেভ হচ্ছে' : 'Saving'}</span>
                          </span>
                        ) : isSelected ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-emerald-600 text-white text-[11px] font-black whitespace-nowrap shadow-xs">
                            <Check size={13} />
                            <span>{isBn ? 'সক্রিয় ডিজাইন' : 'Active Design'}</span>
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center px-3 py-1 rounded-xl border text-[11px] font-black whitespace-nowrap ${
                              isDark
                                ? 'border-slate-700 text-slate-300 group-hover:border-blue-500 group-hover:text-blue-400'
                                : 'border-slate-200 bg-white text-slate-600 group-hover:border-[#2563EB] group-hover:text-[#2563EB]'
                            }`}
                          >
                            {isBn ? 'নির্বাচন করুন' : 'Select'}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Spacious 2-Column Content & Media Editor Form */}
          <form onSubmit={handleSaveSiteInfo} className="space-y-4 sm:space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 items-start">
              {/* LEFT COLUMN: Admission Status, Core Info & Social Links */}
              <div className="space-y-4 sm:space-y-6 min-w-0">
                {/* Admission & Announcement Card */}
                <div
                  className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="min-w-0">
                      <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {isBn ? 'ভর্তি স্ট্যাটাস ও পরিচিতি তথ্য' : 'Admission Status & Core Info'}
                      </h3>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                        {isBn ? 'ওয়েবসাইটের মূল তথ্য ও টপ নোটিশ বার নিয়ন্ত্রণ করুন' : 'Control admission form, ticker and core info'}
                      </p>
                    </div>
                  </div>

                  {/* Admission Open Toggle */}
                  <div
                    className={`p-3.5 sm:p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                      isDark
                        ? 'bg-slate-950/70 border-slate-800'
                        : siteForm.admission_open
                          ? 'bg-emerald-50/60 border-emerald-200/80'
                          : 'bg-amber-50/70 border-amber-200/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className={`text-xs sm:text-sm font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        {isBn ? 'অনলাইন ভর্তি স্ট্যাটাস' : 'Online Admission Status'}
                      </div>
                      <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {siteForm.admission_open
                          ? isBn
                            ? 'চালু রয়েছে — অভিভাবকরা ওয়েবসাইট থেকে আবেদন করতে পারবেন'
                            : 'Open — parents can submit online admission forms'
                          : isBn
                            ? 'বন্ধ রয়েছে — ভর্তি ফরমের বদলে বন্ধের নোটিশ দেখাবে'
                            : 'Paused — displays admission closed notice'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={siteForm.admission_open}
                      onClick={() =>
                        setSiteForm((prev) => ({ ...prev, admission_open: !prev.admission_open }))
                      }
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        siteForm.admission_open ? 'bg-[#059669]' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          siteForm.admission_open ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Admission Note */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                        {isBn ? 'ভর্তি সংক্রান্ত নোট (ঐচ্ছিক)' : 'Admission Note (Optional)'}
                      </label>
                      {siteForm.admission_note && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, admission_note: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={12} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={siteForm.admission_note}
                      onChange={(e) => setSiteForm((prev) => ({ ...prev, admission_note: e.target.value }))}
                      placeholder={isBn ? 'যেমন: ২০২৬ শিক্ষাবর্ষের ভর্তি চলছে' : 'e.g., 2026 admissions are open'}
                      className={inputBaseClass}
                    />
                  </div>

                  {/* Top Notice Ticker */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                        <Megaphone size={13} className="text-[#059669] shrink-0" />
                        <span>{isBn ? 'টপ নোটিশ টিকার (ঐচ্ছিক)' : 'Top Notice Ticker'}</span>
                      </label>
                      {siteForm.ticker_text && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, ticker_text: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={12} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={siteForm.ticker_text}
                      onChange={(e) => setSiteForm((prev) => ({ ...prev, ticker_text: e.target.value }))}
                      placeholder={editorCopy.tickerPlaceholder}
                      className={inputBaseClass}
                    />
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 pt-0.5">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {isBn
                          ? 'ওয়েবসাইটের নোটিশ বোর্ডে বিস্তারিত নোটিশ প্রকাশ করতে চান?'
                          : 'Want to publish detailed notices to the website Notice Board?'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('notices')}
                        className="text-[11px] font-black text-[#2563EB] dark:text-blue-400 hover:underline self-start sm:self-auto shrink-0 cursor-pointer"
                      >
                        {isBn ? 'নোটিশ বোর্ডে যান →' : 'Open Notice Board →'}
                      </button>
                    </div>
                  </div>

                  {/* Institution English Name (SEO) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                        <Globe size={13} className="text-[#2563EB] shrink-0" />
                        <span>
                          {isBn
                            ? 'প্রতিষ্ঠানের ইংরেজি নাম (গুগল সার্চের জন্য জরুরি)'
                            : 'Institution English Name (Important for Google Search)'}
                        </span>
                      </label>
                      {siteForm.english_name && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, english_name: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={12} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={siteForm.english_name}
                      onChange={(e) => setSiteForm((prev) => ({ ...prev, english_name: e.target.value }))}
                      placeholder="e.g. Khademul Quran Model Madrasah, Bogura"
                      maxLength={140}
                      className={inputBaseClass}
                    />
                  </div>

                  {/* Tagline */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                        {isBn ? 'প্রতিষ্ঠানের স্লোগান / ট্যাগলাইন' : 'Institution Tagline'}
                      </label>
                      {siteForm.tagline && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, tagline: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={12} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={siteForm.tagline}
                      onChange={(e) => setSiteForm((prev) => ({ ...prev, tagline: e.target.value }))}
                      placeholder={editorCopy.taglinePlaceholder}
                      className={inputBaseClass}
                    />
                  </div>

                  {/* Established Year & Office Hours */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                          {isBn ? 'স্থাপিত সাল' : 'Established Year'}
                        </label>
                        {siteForm.established_year && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, established_year: '' }))}
                            className="text-[11px] font-bold text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={siteForm.established_year}
                        onChange={(e) =>
                          setSiteForm((prev) => ({ ...prev, established_year: e.target.value }))
                        }
                        placeholder={isBn ? 'যেমন: ২০১০' : 'e.g., 2010'}
                        className={inputBaseClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-black text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                          <Clock size={12} className="text-slate-400" />
                          <span>{isBn ? 'অফিস সময়' : 'Office Hours'}</span>
                        </label>
                        {siteForm.office_hours && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, office_hours: '' }))}
                            className="text-[11px] font-bold text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={siteForm.office_hours}
                        onChange={(e) => setSiteForm((prev) => ({ ...prev, office_hours: e.target.value }))}
                        placeholder={isBn ? 'সকাল ৮:০০ – বিকাল ৪:০০' : '8:00 AM – 4:00 PM'}
                        className={inputBaseClass}
                      />
                    </div>
                  </div>

                  {/* About Institution */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                        {isBn ? 'প্রতিষ্ঠান পরিচিতি' : 'About Institution'}
                      </label>
                      {siteForm.about && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, about: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={12} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={4}
                      value={siteForm.about}
                      onChange={(e) => setSiteForm((prev) => ({ ...prev, about: e.target.value }))}
                      placeholder={editorCopy.aboutPlaceholder}
                      className={textareaBaseClass}
                    />
                  </div>
                </div>

                {/* Social & Map Links Card */}
                <div
                  className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
                  }`}
                >
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <Link2 size={16} className="text-[#2563EB] shrink-0" />
                    <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {isBn ? 'সোশ্যাল ও গুগল ম্যাপ লিংক (ঐচ্ছিক)' : 'Social & Map Links (Optional)'}
                    </h3>
                  </div>

                  <div className="space-y-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                          {isBn ? 'ফেসবুক পেজ লিংক' : 'Facebook URL'}
                        </label>
                        {siteForm.facebook_url && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, facebook_url: '' }))}
                            className="text-[11px] font-bold text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="url"
                        value={siteForm.facebook_url}
                        onChange={(e) => setSiteForm((prev) => ({ ...prev, facebook_url: e.target.value }))}
                        placeholder="https://facebook.com/..."
                        className={inputBaseClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                          {isBn ? 'ইউটিউব চ্যানেল লিংক' : 'YouTube URL'}
                        </label>
                        {siteForm.youtube_url && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, youtube_url: '' }))}
                            className="text-[11px] font-bold text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="url"
                        value={siteForm.youtube_url}
                        onChange={(e) => setSiteForm((prev) => ({ ...prev, youtube_url: e.target.value }))}
                        placeholder="https://youtube.com/..."
                        className={inputBaseClass}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                          {isBn ? 'গুগল ম্যাপ লোকেশন লিংক' : 'Google Maps URL'}
                        </label>
                        {siteForm.map_url && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, map_url: '' }))}
                            className="text-[11px] font-bold text-rose-500 cursor-pointer"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="url"
                        value={siteForm.map_url}
                        onChange={(e) => setSiteForm((prev) => ({ ...prev, map_url: e.target.value }))}
                        placeholder="https://maps.google.com/..."
                        className={inputBaseClass}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Hero Photo, Principal Message & Photo Gallery */}
              <div className="space-y-4 sm:space-y-6 min-w-0">
                {/* Hero Campus Photo Card */}
                <div
                  className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <ImageIcon size={16} className="text-[#2563EB] shrink-0" />
                      <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {isBn ? 'হিরো ক্যাম্পাস ছবি' : 'Hero Campus Photo'}
                      </h3>
                    </div>
                    <span className="text-[11px] font-bold text-slate-400">
                      {isBn ? 'অটো কমপ্রেস (<= ৭৫ KB)' : 'Auto <= 75KB'}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 sm:gap-4">
                    <div
                      className={`w-full sm:w-44 h-36 sm:h-28 rounded-2xl border overflow-hidden flex items-center justify-center shrink-0 ${
                        isDark ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      {siteForm.hero_image_url && isSafeImageSrc(siteForm.hero_image_url) ? (
                        <img
                          src={siteForm.hero_image_url}
                          alt="Hero Preview"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center space-y-1 text-slate-400">
                          <Camera size={24} className="mx-auto" />
                          <span className="text-[10px] font-bold block">
                            {isBn ? 'কোনো ছবি নেই' : 'No Photo'}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="space-y-2.5 flex-1 min-w-0">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                        {isBn
                          ? 'ওয়েবসাইটের উপরের হিরো ব্যানারে প্রতিষ্ঠানের সুন্দর ক্যাম্পাস ছবি যোগ করুন।'
                          : 'Upload a wide campus photo for your website hero section.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadHeroImage}
                          className="hidden"
                          id="public-site-hero-upload"
                        />
                        <label
                          htmlFor="public-site-hero-upload"
                          className={`flex-1 sm:flex-initial h-10 sm:h-9 px-3.5 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                            isDark
                              ? 'bg-slate-800 border-slate-700 text-blue-300 hover:bg-slate-700'
                              : 'bg-slate-50 border-slate-200 text-[#1E3A8A] hover:border-[#2563EB] hover:bg-white'
                          }`}
                        >
                          {uploadingTarget === 'hero' ? (
                            <Loader2 size={14} className="animate-spin shrink-0" />
                          ) : (
                            <Upload size={14} className="shrink-0" />
                          )}
                          <span>
                            {siteForm.hero_image_url
                              ? isBn
                                ? 'ছবি পরিবর্তন করুন'
                                : 'Change Photo'
                              : isBn
                                ? 'হিরো ছবি আপলোড'
                                : 'Upload Hero Photo'}
                          </span>
                        </label>
                        {siteForm.hero_image_url && (
                          <button
                            type="button"
                            onClick={() => setSiteForm((prev) => ({ ...prev, hero_image_url: '' }))}
                            className="h-10 sm:h-9 px-3 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs font-black inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={13} />
                            <span>{isBn ? 'ছবি ডিলিট' : 'Delete Photo'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Principal / Head Teacher / Director Message Card */}
                <div
                  className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
                  }`}
                >
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <Quote size={16} className="text-[#2563EB] shrink-0" />
                    <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {editorCopy.principalSection}
                    </h3>
                  </div>

                  <div className="flex items-center gap-3.5">
                    <div
                      className={`w-16 h-16 sm:w-18 sm:h-18 rounded-2xl border overflow-hidden flex items-center justify-center shrink-0 ${
                        isDark ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      {siteForm.principal_photo_url && isSafeImageSrc(siteForm.principal_photo_url) ? (
                        <img
                          src={siteForm.principal_photo_url}
                          alt="Principal"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User size={24} className="text-slate-400" />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadPrincipalPhoto}
                        className="hidden"
                        id="public-site-principal-upload"
                      />
                      <label
                        htmlFor="public-site-principal-upload"
                        className={`h-10 sm:h-9 px-3.5 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          isDark
                            ? 'bg-slate-800 border-slate-700 text-blue-300 hover:bg-slate-700'
                            : 'bg-slate-50 border-slate-200 text-[#1E3A8A] hover:border-[#2563EB] hover:bg-white'
                        }`}
                      >
                        {uploadingTarget === 'principal' ? (
                          <Loader2 size={14} className="animate-spin shrink-0" />
                        ) : (
                          <Camera size={14} className="shrink-0" />
                        )}
                        <span>
                          {siteForm.principal_photo_url
                            ? isBn
                              ? 'ছবি পরিবর্তন'
                              : 'Change Photo'
                            : isBn
                              ? 'ছবি আপলোড করুন'
                              : 'Upload Photo'}
                        </span>
                      </label>
                      {siteForm.principal_photo_url && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, principal_photo_url: '' }))}
                          className="h-10 sm:h-9 px-3 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs font-black inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={13} />
                          <span>{isBn ? 'ছবি ডিলিট' : 'Delete Photo'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                        {editorCopy.principalNameLabel}
                      </label>
                      <input
                        type="text"
                        value={siteForm.principal_name}
                        onChange={(e) =>
                          setSiteForm((prev) => ({ ...prev, principal_name: e.target.value }))
                        }
                        placeholder={editorCopy.principalNamePlaceholder}
                        className={inputBaseClass}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                        {editorCopy.principalTitleLabel}
                      </label>
                      <input
                        type="text"
                        value={siteForm.principal_title}
                        onChange={(e) =>
                          setSiteForm((prev) => ({ ...prev, principal_title: e.target.value }))
                        }
                        placeholder={editorCopy.principalTitlePlaceholder}
                        className={inputBaseClass}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                        {editorCopy.principalMsgLabel}
                      </label>
                      {siteForm.principal_message && (
                        <button
                          type="button"
                          onClick={() => setSiteForm((prev) => ({ ...prev, principal_message: '' }))}
                          className="text-[11px] font-bold text-rose-500 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                        >
                          <X size={11} />
                          <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      value={siteForm.principal_message}
                      onChange={(e) =>
                        setSiteForm((prev) => ({ ...prev, principal_message: e.target.value }))
                      }
                      placeholder={editorCopy.principalMsgPlaceholder}
                      className={textareaBaseClass}
                    />
                  </div>
                </div>

                {/* Campus Photo Gallery Card */}
                <div
                  className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <ImageIcon size={16} className="text-[#059669] shrink-0" />
                      <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                        {isBn
                          ? `ক্যাম্পাস ফটো গ্যালারি (${toBnDigit(siteForm.gallery_urls.length)}/${toBnDigit(MAX_GALLERY_PHOTOS)})`
                          : `Campus Photo Gallery (${siteForm.gallery_urls.length}/${MAX_GALLERY_PHOTOS})`}
                      </h3>
                    </div>
                    {siteForm.gallery_urls.length < MAX_GALLERY_PHOTOS && (
                      <>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={handleUploadGalleryPhotos}
                          className="hidden"
                          id="public-site-gallery-upload"
                        />
                        <label
                          htmlFor="public-site-gallery-upload"
                          className="w-full sm:w-auto h-10 sm:h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
                        >
                          {uploadingTarget === 'gallery' ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Upload size={13} />
                          )}
                          <span>{isBn ? 'গ্যালারি ছবি যোগ করুন' : 'Add Gallery Photos'}</span>
                        </label>
                      </>
                    )}
                  </div>

                  {siteForm.gallery_urls.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                      {siteForm.gallery_urls.map((imgUrl, idx) => (
                        <div
                          key={idx}
                          className="relative group aspect-[4/3] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          {isSafeImageSrc(imgUrl) && (
                            <img
                              src={imgUrl}
                              alt={`Gallery ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                          )}
                          <button
                            type="button"
                            aria-label={isBn ? 'ছবি ডিলিট করুন' : 'Delete photo'}
                            onClick={() =>
                              setSiteForm((prev) => ({
                                ...prev,
                                gallery_urls: prev.gallery_urls.filter((_, i) => i !== idx),
                              }))
                            }
                            className="absolute top-1.5 right-1.5 w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-rose-600/90 hover:bg-rose-700 text-white flex items-center justify-center shadow-sm cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {editorCopy.galleryHint}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Privacy & Security Settings (Optional) Card */}
            <div
              className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-5 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isDark ? 'bg-emerald-950/60 text-emerald-400' : 'bg-emerald-50 text-emerald-600'
                    }`}
                  >
                    <ShieldCheck size={18} />
                  </div>
                  <div className="min-w-0">
                    <h3 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                      {isBn
                        ? 'প্রাইভেসি ও সিকিউরিটি সেটিংস (ঐচ্ছিক)'
                        : 'Privacy & Security Settings (Optional)'}
                    </h3>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                      {isBn
                        ? 'পাবলিক ওয়েবসাইটে কোন তথ্য দৃশ্যমান থাকবে এবং রেজাল্ট কীভাবে চেক করা যাবে তা নিয়ন্ত্রণ করুন।'
                        : 'Control what public details are visible and how students look up results.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Visibility Toggles */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* 1. Show Student Count */}
                <label
                  className={`flex items-start justify-between gap-3 p-3.5 sm:p-4 rounded-2xl border cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      : 'bg-slate-50/70 border-slate-200/80 hover:border-blue-200'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className={`text-xs sm:text-sm font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                      {isBn
                        ? 'ওয়েবসাইটে মোট শিক্ষার্থীর সংখ্যা প্রদর্শন করুন'
                        : 'Show Total Student Count on Website'}
                    </div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                      {isBn
                        ? 'বন্ধ করলে পাবলিক ওয়েবসাইটে মোট শিক্ষার্থীর সংখ্যা দেখা যাবে না।'
                        : 'When turned off, total student count is completely hidden from the public website.'}
                    </p>
                  </div>
                  <div className="relative inline-flex items-center shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      checked={siteForm.show_student_count}
                      onChange={(e) =>
                        setSiteForm((prev) => ({ ...prev, show_student_count: e.target.checked }))
                      }
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-[#2563EB] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                  </div>
                </label>

                {/* 2. Show Teachers */}
                <label
                  className={`flex items-start justify-between gap-3 p-3.5 sm:p-4 rounded-2xl border cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      : 'bg-slate-50/70 border-slate-200/80 hover:border-blue-200'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className={`text-xs sm:text-sm font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                      {isBn
                        ? 'ওয়েবসাইটে শিক্ষকদের তথ্য ও তালিকা প্রদর্শন করুন'
                        : 'Show Teachers Directory on Website'}
                    </div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                      {isBn
                        ? 'বন্ধ করলে শিক্ষকদের নাম, ছবি ও তথ্য ওয়েবসাইট থেকে সম্পূর্ণ গোপন থাকবে।'
                        : 'When turned off, teacher names, photos, and count are completely hidden.'}
                    </p>
                  </div>
                  <div className="relative inline-flex items-center shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      checked={siteForm.show_teachers}
                      onChange={(e) =>
                        setSiteForm((prev) => ({ ...prev, show_teachers: e.target.checked }))
                      }
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-[#2563EB] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                  </div>
                </label>
              </div>

              {/* 3. Result Search Security Mode */}
              <div className="space-y-2.5 pt-1">
                <div className="space-y-0.5">
                  <label className={`text-xs sm:text-sm font-black block ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                    {isBn ? 'রেজাল্ট সার্চ সিকিউরিটি' : 'Result Search Security'}
                  </label>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                    {isBn
                      ? 'রোল নম্বরের পরিবর্তে রেজিস্ট্রেশন বা মোবাইল নম্বর চালু করলে এক শিক্ষার্থীর রেজাল্ট ও ছবি অন্য কেউ বের করতে পারবে না।'
                      : 'Requiring registration or guardian phone number prevents others from looking up a student’s marksheet and photo by guessing roll numbers.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        value: 'roll' as PublicResultSearchMode,
                        titleBn: 'রোল নম্বর দিয়ে (সাধারণ)',
                        titleEn: 'By Roll Number (Standard)',
                        descBn: 'শ্রেণি, পরীক্ষা ও রোল নম্বর দিয়ে রেজাল্ট দেখা যাবে',
                        descEn: 'Lookup with class, exam & roll number',
                      },
                      {
                        value: 'reg_no' as PublicResultSearchMode,
                        titleBn: 'শুধু রেজিস্ট্রেশন নম্বর (সুরক্ষিত)',
                        titleEn: 'Registration Number Only (Secure)',
                        descBn: 'শুধুমাত্র সঠিক রেজিস্ট্রেশন নম্বরেই রেজাল্ট খুলবে',
                        descEn: 'Requires exact student registration number',
                      },
                      {
                        value: 'reg_or_phone' as PublicResultSearchMode,
                        titleBn: 'রেজিঃ নম্বর বা মোবাইল নম্বর (সুরক্ষিত)',
                        titleEn: 'Reg. No. or Phone Number (Secure)',
                        descBn: 'রেজিস্ট্রেশন অথবা অভিভাবকের মোবাইল নম্বরে রেজাল্ট খুলবে',
                        descEn: 'Accepts registration number or guardian phone',
                      },
                    ]
                  ).map((opt) => {
                    const selected = siteForm.result_search_mode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setSiteForm((prev) => ({ ...prev, result_search_mode: opt.value }))
                        }
                        className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                          selected
                            ? isDark
                              ? 'bg-blue-950/50 border-blue-500 ring-1 ring-blue-500/40'
                              : 'bg-blue-50/80 border-[#2563EB] ring-1 ring-blue-500/20'
                            : isDark
                              ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                              : 'bg-slate-50/70 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            selected
                              ? 'border-[#2563EB] bg-[#2563EB]'
                              : 'border-slate-400 dark:border-slate-600'
                          }`}
                        >
                          {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <div
                            className={`text-xs font-black leading-snug ${
                              selected
                                ? isDark
                                  ? 'text-blue-200'
                                  : 'text-[#1E3A8A]'
                                : isDark
                                  ? 'text-slate-200'
                                  : 'text-slate-800'
                            }`}
                          >
                            {isBn ? opt.titleBn : opt.titleEn}
                          </div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
                            {isBn ? opt.descBn : opt.descEn}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Online Payment System Section */}
            <div
              className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Wallet size={18} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                      {isBn ? 'অনলাইন পেমেন্ট সিস্টেম (Online Payment)' : 'Online Payment System'}
                    </h4>
                    <p className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {isBn
                        ? 'পাবলিক ওয়েবসাইটে বিকাশ, নগদ, রকেট বা ব্যাংক একাউন্ট দেখিয়ে সহজেই বেতন, ভর্তি ফি বা দান-অনুদান গ্রহণ করুন।'
                        : 'Display bKash, Nagad, Rocket, or Bank account details on your public website for tuition fees and donations.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Main Toggle */}
              <label
                className={`flex items-start justify-between gap-3 p-3.5 sm:p-4 rounded-2xl border cursor-pointer transition-colors ${
                  siteForm.online_payment.enabled
                    ? isDark
                      ? 'bg-emerald-950/30 border-emerald-700/70'
                      : 'bg-emerald-50/70 border-emerald-300/80'
                    : isDark
                      ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      : 'bg-slate-50/70 border-slate-200/80 hover:border-blue-200'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className={`text-xs sm:text-sm font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                    {isBn ? 'পাবলিক ওয়েবসাইটে অনলাইন পেমেন্ট দেখান' : 'Show Online Payment on Public Website'}
                  </div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                    {isBn
                      ? 'চালু থাকলে ওয়েবসাইটে পেমেন্ট সেকশন প্রদর্শিত হবে। বন্ধ থাকলে ওয়েবসাইটে কোনো পরিবর্তন হবে না।'
                      : 'When enabled, the Online Payment section appears on your public site.'}
                  </p>
                </div>
                <div className="relative inline-flex items-center shrink-0 mt-0.5">
                  <input
                    type="checkbox"
                    checked={Boolean(siteForm.online_payment.enabled)}
                    onChange={(e) =>
                      setSiteForm((prev) => ({
                        ...prev,
                        online_payment: { ...prev.online_payment, enabled: e.target.checked },
                      }))
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-emerald-600 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                </div>
              </label>

              {siteForm.online_payment.enabled && (
                <div className="space-y-4 pt-1">
                  {/* Title & Instruction */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <label className={`text-xs font-black block ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        {isBn ? 'সেকশন শিরোনাম (Title)' : 'Section Title'}
                      </label>
                      <input
                        type="text"
                        maxLength={140}
                        value={siteForm.online_payment.title || ''}
                        onChange={(e) =>
                          setSiteForm((prev) => ({
                            ...prev,
                            online_payment: { ...prev.online_payment, title: e.target.value },
                          }))
                        }
                        placeholder="অনলাইন পেমেন্ট / দান ও অনুদান"
                        className={`w-full h-11 px-3.5 rounded-xl border text-xs sm:text-sm font-bold outline-none transition-all ${
                          isDark
                            ? 'bg-slate-950 border-slate-800 text-white focus:border-emerald-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-[#2563EB]'
                        }`}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className={`text-xs font-black block ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        {isBn ? 'সংক্ষিপ্ত নির্দেশনা (Instruction - ঐচ্ছিক)' : 'Short Instruction (Optional)'}
                      </label>
                      <input
                        type="text"
                        maxLength={400}
                        value={siteForm.online_payment.instruction || ''}
                        onChange={(e) =>
                          setSiteForm((prev) => ({
                            ...prev,
                            online_payment: { ...prev.online_payment, instruction: e.target.value },
                          }))
                        }
                        placeholder={isBn ? 'যেমন: টাকা পাঠানোর আগে নাম্বার ভালো করে যাচাই করুন।' : 'e.g., Please verify the number before sending.'}
                        className={`w-full h-11 px-3.5 rounded-xl border text-xs sm:text-sm font-bold outline-none transition-all ${
                          isDark
                            ? 'bg-slate-950 border-slate-800 text-white focus:border-emerald-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-[#2563EB]'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Payment Numbers Grid */}
                  <div className="space-y-2.5">
                    <div className={`text-xs font-black ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {isBn ? 'পেমেন্ট নাম্বারসমূহ' : 'Payment Numbers'}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {/* bKash */}
                      <div
                        className={`p-3.5 rounded-2xl border space-y-2.5 ${
                          isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-rose-50/40 border-rose-200/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#E2136E]">
                            <Smartphone size={14} />
                            bKash (বিকাশ)
                          </span>
                          <select
                            value={siteForm.online_payment.bkash_type || 'personal'}
                            onChange={(e) =>
                              setSiteForm((prev) => ({
                                ...prev,
                                online_payment: {
                                  ...prev.online_payment,
                                  bkash_type: normalizePaymentAccountType(e.target.value),
                                },
                              }))
                            }
                            aria-label="bKash Account Type"
                            className={`h-8 px-2 rounded-lg border text-[11px] font-bold outline-none ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-200'
                                : 'bg-white border-rose-200 text-slate-700'
                            }`}
                          >
                            <option value="personal">Personal</option>
                            <option value="merchant">Merchant</option>
                            <option value="agent">Agent</option>
                          </select>
                        </div>
                        <input
                          type="tel"
                          maxLength={30}
                          value={siteForm.online_payment.bkash_number || ''}
                          onChange={(e) =>
                            setSiteForm((prev) => ({
                              ...prev,
                              online_payment: { ...prev.online_payment, bkash_number: e.target.value },
                            }))
                          }
                          placeholder="01XXXXXXXXX"
                          className={`w-full h-10 px-3 rounded-xl border text-xs sm:text-sm font-bold tracking-wide outline-none ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-white focus:border-[#E2136E]'
                              : 'bg-white border-rose-200 text-slate-900 focus:border-[#E2136E]'
                          }`}
                        />
                      </div>

                      {/* Nagad */}
                      <div
                        className={`p-3.5 rounded-2xl border space-y-2.5 ${
                          isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-amber-50/50 border-amber-200/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#D97706]">
                            <Smartphone size={14} />
                            Nagad (নগদ)
                          </span>
                          <select
                            value={siteForm.online_payment.nagad_type || 'personal'}
                            onChange={(e) =>
                              setSiteForm((prev) => ({
                                ...prev,
                                online_payment: {
                                  ...prev.online_payment,
                                  nagad_type: normalizePaymentAccountType(e.target.value),
                                },
                              }))
                            }
                            aria-label="Nagad Account Type"
                            className={`h-8 px-2 rounded-lg border text-[11px] font-bold outline-none ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-200'
                                : 'bg-white border-amber-200 text-slate-700'
                            }`}
                          >
                            <option value="personal">Personal</option>
                            <option value="merchant">Merchant</option>
                            <option value="agent">Agent</option>
                          </select>
                        </div>
                        <input
                          type="tel"
                          maxLength={30}
                          value={siteForm.online_payment.nagad_number || ''}
                          onChange={(e) =>
                            setSiteForm((prev) => ({
                              ...prev,
                              online_payment: { ...prev.online_payment, nagad_number: e.target.value },
                            }))
                          }
                          placeholder="01XXXXXXXXX"
                          className={`w-full h-10 px-3 rounded-xl border text-xs sm:text-sm font-bold tracking-wide outline-none ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-white focus:border-[#F6921E]'
                              : 'bg-white border-amber-200 text-slate-900 focus:border-[#F6921E]'
                          }`}
                        />
                      </div>

                      {/* Rocket */}
                      <div
                        className={`p-3.5 rounded-2xl border space-y-2.5 ${
                          isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-purple-50/50 border-purple-200/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#8C3494]">
                            <Smartphone size={14} />
                            Rocket (রকেট)
                          </span>
                          <select
                            value={siteForm.online_payment.rocket_type || 'personal'}
                            onChange={(e) =>
                              setSiteForm((prev) => ({
                                ...prev,
                                online_payment: {
                                  ...prev.online_payment,
                                  rocket_type: normalizePaymentAccountType(e.target.value),
                                },
                              }))
                            }
                            aria-label="Rocket Account Type"
                            className={`h-8 px-2 rounded-lg border text-[11px] font-bold outline-none ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-200'
                                : 'bg-white border-purple-200 text-slate-700'
                            }`}
                          >
                            <option value="personal">Personal</option>
                            <option value="merchant">Merchant</option>
                            <option value="agent">Agent</option>
                          </select>
                        </div>
                        <input
                          type="tel"
                          maxLength={30}
                          value={siteForm.online_payment.rocket_number || ''}
                          onChange={(e) =>
                            setSiteForm((prev) => ({
                              ...prev,
                              online_payment: { ...prev.online_payment, rocket_number: e.target.value },
                            }))
                          }
                          placeholder="01XXXXXXXXXX"
                          className={`w-full h-10 px-3 rounded-xl border text-xs sm:text-sm font-bold tracking-wide outline-none ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-white focus:border-[#8C3494]'
                              : 'bg-white border-purple-200 text-slate-900 focus:border-[#8C3494]'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Bank Account Details */}
                    <div className="space-y-1.5 pt-1">
                      <label className={`text-xs font-black flex items-center gap-1.5 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                        <Landmark size={14} className="text-blue-600 dark:text-blue-400" />
                        <span>{isBn ? 'ব্যাংক একাউন্ট তথ্য (ঐচ্ছিক)' : 'Bank Account Details (Optional)'}</span>
                      </label>
                      <textarea
                        rows={3}
                        maxLength={600}
                        value={siteForm.online_payment.bank_details || ''}
                        onChange={(e) =>
                          setSiteForm((prev) => ({
                            ...prev,
                            online_payment: { ...prev.online_payment, bank_details: e.target.value },
                          }))
                        }
                        placeholder={
                          isBn
                            ? 'ব্যাংকের নাম, একাউন্টের নাম, একাউন্ট নং, শাখা (যেমন: Islami Bank Bangladesh, A/C Name: ..., A/C No: ..., Branch: ...)'
                            : 'Bank Name, Account Name, Account Number, Branch'
                        }
                        className={`w-full p-3 rounded-xl border text-xs sm:text-sm font-medium outline-none transition-all resize-y ${
                          isDark
                            ? 'bg-slate-950 border-slate-800 text-white focus:border-blue-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-[#2563EB]'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Optional TrxID Confirmation Form Toggle */}
                  <label
                    className={`flex items-start justify-between gap-3 p-3.5 sm:p-4 rounded-2xl border cursor-pointer transition-colors ${
                      isDark
                        ? 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                        : 'bg-slate-50/80 border-slate-200/90 hover:border-blue-200'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className={`text-xs sm:text-sm font-black ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                        {isBn
                          ? 'ট্রানজেকশন আইডি (TrxID) সাবমিট ফর্ম চালু রাখুন'
                          : 'Enable Transaction ID (TrxID) Submission Form'}
                      </div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                        {isBn
                          ? 'বন্ধ থাকলে শুধু পেমেন্ট নাম্বার দেখাবে এবং ক্লিক করলেই বিকাশ/নগদ অ্যাপ ওপেন হবে। চালু থাকলে পেমেন্টের পর TrxID জমা দেওয়ার ফর্ম দেখাবে।'
                          : 'When off, only payment numbers with 1-tap Copy & Open App buttons are shown. When on, visitors can submit TrxID confirmation details after paying.'}
                      </p>
                    </div>
                    <div className="relative inline-flex items-center shrink-0 mt-0.5">
                      <input
                        type="checkbox"
                        checked={Boolean(siteForm.online_payment.enable_trx_form)}
                        onChange={(e) =>
                          setSiteForm((prev) => ({
                            ...prev,
                            online_payment: { ...prev.online_payment, enable_trx_form: e.target.checked },
                          }))
                        }
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-[#2563EB] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                    </div>
                  </label>
                </div>
              )}
            </div>

            {/* Inline feedback banner near Save button so mobile/scrolled users always see save/error status */}
            {feedback && (
              <div
                className={`px-4 py-3 rounded-2xl border text-xs sm:text-sm font-bold flex items-center gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 size={16} className="shrink-0" />
                ) : (
                  <AlertCircle size={16} className="shrink-0" />
                )}
                <span>{feedback.message}</span>
              </div>
            )}

            {/* Bottom Save & Reset Action Bar */}
            <div
              className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
              }`}
            >
              <button
                type="submit"
                disabled={savingSiteInfo}
                className="h-11 px-6 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {savingSiteInfo ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                <span>{isBn ? 'সকল তথ্য সংরক্ষণ করুন' : 'Save Website Info'}</span>
              </button>

              {confirmResetSite ? (
                <div className="grid grid-cols-2 sm:flex sm:items-center justify-end gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    disabled={savingSiteInfo}
                    onClick={handleResetSiteInfo}
                    className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer whitespace-nowrap"
                  >
                    {isBn ? 'নিশ্চিত মুছুন' : 'Confirm Reset'}
                  </button>
                  <button
                    type="button"
                    disabled={savingSiteInfo}
                    onClick={() => setConfirmResetSite(false)}
                    className={`h-10 px-4 rounded-xl border text-xs font-bold cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-300'
                        : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    {isBn ? 'বাতিল' : 'Cancel'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingSiteInfo}
                  onClick={() => setConfirmResetSite(true)}
                  className={`h-10 px-4 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    isDark
                      ? 'bg-rose-950/30 border-rose-800/60 text-rose-300 hover:bg-rose-950/60'
                      : 'bg-rose-50/70 border-rose-200 text-rose-600 hover:bg-rose-100'
                  }`}
                >
                  <RotateCcw size={14} />
                  <span>{isBn ? 'তথ্য মুছে ডিফল্ট করুন' : 'Reset to Default'}</span>
                </button>
              )}
            </div>
          </form>

          {/* Submitted Online Payment Confirmations List */}
          {(siteForm.online_payment.enable_trx_form || publicPayments.length > 0) && (
            <section
              className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 ${
                isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                    <CheckCircle2 size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className={`text-sm sm:text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                        {isBn ? 'জমাকৃত পেমেন্ট কনফার্মেশন' : 'Submitted Payment Confirmations'}
                      </h4>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-blue-100 text-[#1E3A8A] dark:bg-blue-950 dark:text-blue-300">
                        {isBn ? toBnDigit(String(publicPayments.length)) : publicPayments.length}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {isBn
                        ? 'পাবলিক ওয়েবসাইট থেকে জমা দেওয়া সর্বশেষ ৫০টি পেমেন্ট কনফার্মেশন ও TrxID'
                        : 'Latest 50 TrxID payment confirmations submitted from your public website'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={fetchPublicPayments}
                  disabled={loadingPublicPayments}
                  className={`h-9 px-3.5 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <RefreshCw size={13} className={loadingPublicPayments ? 'animate-spin' : ''} />
                  <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
                </button>
              </div>

              {loadingPublicPayments && publicPayments.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
                  <Loader2 size={16} className="animate-spin text-[#2563EB]" />
                  <span>{isBn ? 'লোড হচ্ছে...' : 'Loading...'}</span>
                </div>
              ) : publicPayments.length === 0 ? (
                <div
                  className={`p-5 rounded-2xl border border-dashed text-center text-xs font-bold ${
                    isDark
                      ? 'border-slate-800 text-slate-400 bg-slate-950/40'
                      : 'border-slate-200 text-slate-500 bg-slate-50/70'
                  }`}
                >
                  {isBn
                    ? 'এখনো কোনো অনলাইন পেমেন্ট কনফার্মেশন জমা পড়েনি।'
                    : 'No online payment confirmations submitted yet.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {publicPayments.map((item) => {
                    const p = item.parsed;
                    const methodColor =
                      p.method === 'bKash'
                        ? 'bg-[#E2136E]/10 text-[#E2136E] border-[#E2136E]/25'
                        : p.method === 'Nagad'
                          ? 'bg-[#F6921E]/15 text-[#C2410C] border-[#F6921E]/30'
                          : p.method === 'Rocket'
                            ? 'bg-[#8C3494]/10 text-[#8C3494] border-[#8C3494]/25'
                            : 'bg-blue-50 text-[#2563EB] border-blue-200';
                    const submittedLabel = p.submitted_at
                      ? new Date(p.submitted_at).toLocaleString(isBn ? 'bn-BD' : 'en-GB', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '';
                    return (
                      <div
                        key={item.id}
                        className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                          isDark
                            ? 'bg-slate-950/60 border-slate-800'
                            : 'bg-slate-50/70 border-slate-200/80'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-black ${methodColor}`}>
                              {p.method}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-black tabular-nums">
                              ৳ {isBn ? toBnDigit(String(p.amount)) : p.amount}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                                isDark ? 'bg-slate-800 text-slate-300' : 'bg-white border border-slate-200 text-slate-600'
                              }`}
                            >
                              {p.purpose}
                            </span>
                            {submittedLabel && (
                              <span className="text-[11px] font-medium text-slate-400">
                                {submittedLabel}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span className={`font-black ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                              {p.payer_name}
                            </span>
                            {p.payer_phone && (
                              <a
                                href={`tel:${p.payer_phone}`}
                                className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:underline"
                              >
                                <Phone size={12} />
                                <span>{p.payer_phone}</span>
                              </a>
                            )}
                          </div>

                          {p.trx_id && (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                TrxID:
                              </span>
                              <code
                                className={`px-2 py-0.5 rounded-md text-xs font-black break-all ${
                                  isDark ? 'bg-slate-800 text-amber-300' : 'bg-amber-50 border border-amber-200 text-amber-900'
                                }`}
                              >
                                {p.trx_id}
                              </code>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(p.trx_id).catch(() => {});
                                  setCopiedTrxId(item.id);
                                  setTimeout(() => setCopiedTrxId(null), 1800);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-[#2563EB] cursor-pointer"
                              >
                                {copiedTrxId === item.id ? (
                                  <>
                                    <Check size={12} className="text-emerald-600" />
                                    <span className="text-emerald-600">{isBn ? 'কপি হয়েছে' : 'Copied'}</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} />
                                    <span>{isBn ? 'কপি' : 'Copy'}</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}

                          {p.student_note && (
                            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 break-words">
                              {isBn ? 'নোট: ' : 'Note: '}
                              {p.student_note}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                          {confirmDeletePaymentId === item.id ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingPaymentId === item.id}
                                onClick={() => handleDeletePublicPayment(item.id)}
                                className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black cursor-pointer disabled:opacity-50"
                              >
                                {deletingPaymentId === item.id ? '...' : isBn ? 'নিশ্চিত মুছুন' : 'Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePaymentId(null)}
                                className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                  isDark
                                    ? 'bg-slate-800 border-slate-700 text-slate-300'
                                    : 'bg-white border-slate-200 text-slate-600'
                                }`}
                              >
                                {isBn ? 'বাতিল' : 'Cancel'}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePaymentId(item.id)}
                              title={isBn ? 'মুছে ফেলুন' : 'Delete'}
                              className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                isDark
                                  ? 'bg-slate-900 border-slate-700 text-rose-400 hover:bg-rose-950/40'
                                  : 'bg-white border-slate-200 text-rose-600 hover:bg-rose-50'
                              }`}
                            >
                              <Trash2 size={13} />
                              <span>{isBn ? 'মুছুন' : 'Clear'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB 2: WEBSITE NOTICE BOARD */}
      {activeTab === 'notices' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          {/* Left: Publish / Edit Notice Form */}
          <form
            onSubmit={handleSaveWebsiteNotice}
            className={`lg:col-span-5 p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 min-w-0 ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                <div
                  className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0 ${
                    isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-50 text-[#059669]'
                  }`}
                >
                  <Megaphone size={18} className="sm:w-[19px] sm:h-[19px]" />
                </div>
                <div className="min-w-0">
                  <h2
                    className={`text-sm sm:text-base font-black leading-snug ${
                      isDark ? 'text-white' : 'text-[#1E3A8A]'
                    }`}
                  >
                    {editingNoticeId
                      ? isBn
                        ? 'নোটিশ সম্পাদনা করুন'
                        : 'Edit Website Notice'
                      : isBn
                        ? 'নতুন ওয়েবসাইট নোটিশ প্রকাশ করুন'
                        : 'Publish Website Notice'}
                  </h2>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {isBn
                      ? 'এখানে নোটিশ লিখলেই স্বয়ংক্রিয়ভাবে পাবলিক ওয়েবসাইটের নোটিশ বোর্ডে দেখাবে'
                      : 'Notices published here appear automatically on your public website'}
                  </p>
                </div>
              </div>
              {editingNoticeId && (
                <button
                  type="button"
                  onClick={handleCancelEditNotice}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <X size={13} />
                  <span>{isBn ? 'বাতিল' : 'Cancel'}</span>
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-700 dark:text-slate-300 block">
                {isBn ? 'নোটিশের শিরোনাম' : 'Notice Title'} <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder={
                  isBn
                    ? 'যেমন: অর্ধবার্ষিক পরীক্ষার সময়সূচি ও ছুটি সংক্রান্ত নোটিশ'
                    : 'e.g., Mid-term Exam Schedule & Holiday Notice'
                }
                className={inputBaseClass}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-black text-slate-700 dark:text-slate-300">
                  {isBn ? 'বিস্তারিত নোটিশ' : 'Notice Details'} <span className="text-rose-500">*</span>
                </label>
                <span className="text-[10px] font-bold text-slate-400 tabular-nums shrink-0">
                  {isBn ? toBnDigit(noticeMessage.length) : noticeMessage.length}/{isBn ? '২০০০' : '2000'}
                </span>
              </div>
              <textarea
                rows={5}
                required
                maxLength={2000}
                value={noticeMessage}
                onChange={(e) => setNoticeMessage(e.target.value)}
                placeholder={
                  isBn
                    ? 'শিক্ষার্থী ও অভিভাবকদের উদ্দেশ্যে বিস্তারিত নোটিশ এখানে লিখুন...'
                    : 'Write the full notice announcement for students and guardians...'
                }
                className={textareaBaseClass}
              />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingNotice}
                className="flex-1 h-11 px-5 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
              >
                {savingNotice ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : editingNoticeId ? (
                  <Save size={16} />
                ) : (
                  <Plus size={16} />
                )}
                <span>
                  {savingNotice
                    ? isBn
                      ? 'প্রকাশ হচ্ছে...'
                      : 'Publishing...'
                    : editingNoticeId
                      ? isBn
                        ? 'আপডেট সংরক্ষণ করুন'
                        : 'Save Changes'
                      : isBn
                        ? 'নোটিশ প্রকাশ করুন'
                        : 'Publish Notice'}
                </span>
              </button>
              {editingNoticeId && (
                <button
                  type="button"
                  onClick={handleCancelEditNotice}
                  className={`h-11 px-4 rounded-xl border text-xs font-black cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
              )}
            </div>

            <div
              className={`p-3 rounded-2xl border text-[11px] font-medium leading-relaxed ${
                isDark
                  ? 'bg-slate-950/60 border-slate-800 text-slate-400'
                  : 'bg-blue-50/60 border-blue-100 text-slate-600'
              }`}
            >
              {isBn
                ? 'টিপস: প্যারেন্ট পোর্টাল চালু না থাকলেও এই নোটিশগুলো সরাসরি আপনার পাবলিক ওয়েবসাইটের নোটিশ বোর্ডে এবং টপ টিকারে (যদি আলাদা টিকার না থাকে) প্রদর্শিত হবে।'
                : 'Tip: These notices display directly on your Public Website Notice Board even when Parent Portal is disabled.'}
            </div>
          </form>

          {/* Right: Published Website Notices List */}
          <div
            className={`lg:col-span-7 p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 min-w-0 ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <h3
                  className={`text-sm sm:text-base font-black ${
                    isDark ? 'text-white' : 'text-[#1E3A8A]'
                  }`}
                >
                  {isBn ? 'প্রকাশিত ওয়েবসাইট নোটিশসমূহ' : 'Published Website Notices'}
                </h3>
                <span className="text-xs font-black text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  ({isBn ? toBnDigit(websiteNotices.length) : websiteNotices.length})
                </span>
              </div>
              <a
                href={previewHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-black text-[#2563EB] dark:text-blue-400 hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <span>{isBn ? 'ওয়েবসাইটে দেখুন' : 'View on Website'}</span>
                <ExternalLink size={12} />
              </a>
            </div>

            {websiteNotices.length === 0 ? (
              <div
                className={`py-10 sm:py-12 px-4 sm:px-6 rounded-2xl border border-dashed text-center space-y-2.5 ${
                  isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div
                  className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center ${
                    isDark ? 'bg-slate-800 text-slate-400' : 'bg-white border border-slate-200 text-slate-400'
                  }`}
                >
                  <Bell size={22} />
                </div>
                <div className={`text-sm font-black ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                  {isBn ? 'এখনো কোনো ওয়েবসাইট নোটিশ যুক্ত করা হয়নি' : 'No website notices published yet'}
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                  {isBn
                    ? 'ফর্ম থেকে শিরোনাম ও বিবরণ লিখে প্রকাশ করলে সাথে সাথেই আপনার পাবলিক ওয়েবসাইটের নোটিশ বোর্ডে চলে যাবে।'
                    : 'Use the form to publish your first announcement directly to the public website notice board.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {websiteNotices.map((notice) => {
                  const isEditingThis = editingNoticeId === notice.id;
                  const isDeletingThis = deletingNoticeId === notice.id;
                  const formattedDate = (() => {
                    try {
                      const d = new Date(notice.created_at);
                      if (Number.isNaN(d.getTime())) return '';
                      return d.toLocaleDateString(isBn ? 'bn-BD' : 'en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      });
                    } catch {
                      return '';
                    }
                  })();

                  return (
                    <div
                      key={notice.id}
                      className={`p-3.5 sm:p-4 rounded-2xl border transition-all space-y-2.5 ${
                        isEditingThis
                          ? isDark
                            ? 'border-blue-500 bg-blue-950/20'
                            : 'border-[#2563EB] bg-blue-50/40'
                          : isDark
                            ? 'border-slate-800 bg-slate-950/50'
                            : 'border-slate-200/80 bg-slate-50/50'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <h4
                          className={`text-sm font-black leading-snug break-words ${
                            isDark ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {notice.title}
                        </h4>
                        {formattedDate && (
                          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                            <Calendar size={11} />
                            <span>{formattedDate}</span>
                          </div>
                        )}
                      </div>

                      <p
                        className={`text-xs sm:text-[13px] font-medium leading-relaxed whitespace-pre-line break-words ${
                          isDark ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {notice.message}
                      </p>

                      <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingNotice || isDeletingThis}
                          onClick={() => handleStartEditNotice(notice)}
                          className={`h-9 sm:h-8 px-3 rounded-xl border text-xs sm:text-[11px] font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-blue-400 hover:bg-slate-800'
                              : 'bg-white border-slate-200 text-[#2563EB] hover:bg-blue-50'
                          }`}
                        >
                          <Edit3 size={13} />
                          <span>{isBn ? 'এডিট' : 'Edit'}</span>
                        </button>

                        {confirmDeleteNoticeId === notice.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => handleDeleteWebsiteNotice(notice.id)}
                              className="flex-1 sm:flex-initial h-9 sm:h-8 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-[11px] font-black cursor-pointer inline-flex items-center justify-center gap-1 whitespace-nowrap"
                            >
                              {isDeletingThis && <Loader2 size={11} className="animate-spin" />}
                              <span>{isBn ? 'নিশ্চিত' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => setConfirmDeleteNoticeId(null)}
                              className={`h-9 sm:h-8 px-2.5 rounded-xl border text-xs sm:text-[11px] font-bold cursor-pointer ${
                                isDark
                                  ? 'bg-slate-900 border-slate-700 text-slate-300'
                                  : 'bg-white border-slate-200 text-slate-600'
                              }`}
                            >
                              {isBn ? 'না' : 'No'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={savingNotice || isDeletingThis}
                            onClick={() => setConfirmDeleteNoticeId(notice.id)}
                            className={`h-9 sm:h-8 px-3 rounded-xl border text-xs sm:text-[11px] font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                              isDark
                                ? 'bg-rose-950/30 border-rose-800/60 text-rose-300 hover:bg-rose-950/60'
                                : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                            }`}
                          >
                            <Trash2 size={13} />
                            <span>{isBn ? 'মুছুন' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ONLINE ADMISSIONS */}
      {activeTab === 'admissions' && (
        <div
          className={`p-3.5 sm:p-5 md:p-6 rounded-2xl sm:rounded-3xl border space-y-4 sm:space-y-5 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
          }`}
        >
          <div className="flex items-start sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <h2 className={`text-[15px] sm:text-lg font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'}`}>
                {isBn ? 'অনলাইন ভর্তি আবেদনসমূহ' : 'Online Admission Applications'}
              </h2>
              <span className="text-xs font-black text-amber-600 dark:text-amber-400 tabular-nums">
                ({isBn ? toBnDigit(pendingCount) : pendingCount} {isBn ? 'অপেক্ষমাণ' : 'pending'})
              </span>
            </div>
            <button
              type="button"
              onClick={fetchApplications}
              disabled={loading}
              className={`h-9 px-3 sm:px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>
          </div>

          {/* Status Filter Segmented Bar */}
          <div
            className={`grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-xl border w-full sm:w-auto ${
              isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100/90 border-slate-200/80'
            }`}
          >
            {[
              {
                id: 'pending' as const,
                label: isBn ? `অপেক্ষমাণ (${toBnDigit(pendingCount)})` : `Pending (${pendingCount})`,
              },
              {
                id: 'rejected' as const,
                label: isBn ? `বাতিলকৃত (${toBnDigit(rejectedCount)})` : `Rejected (${rejectedCount})`,
              },
              {
                id: 'all' as const,
                label: isBn ? `সকল (${toBnDigit(applications.length)})` : `All (${applications.length})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-w-0 h-9 px-1.5 sm:px-3.5 rounded-lg text-[11px] sm:text-xs font-black transition-all cursor-pointer truncate tabular-nums ${
                  statusFilter === tab.id
                    ? isDark
                      ? 'bg-[#2563EB] text-white shadow-sm'
                      : 'bg-white text-[#1E3A8A] shadow-sm'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2">
              <Loader2 size={26} className="animate-spin text-[#2563EB]" />
              <span className="text-xs font-bold text-slate-400">
                {isBn ? 'আবেদনগুলো লোড হচ্ছে...' : 'Loading applications...'}
              </span>
            </div>
          ) : errorMsg ? (
            <div
              className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
                isDark
                  ? 'bg-rose-950/30 border-rose-800 text-rose-300'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              <AlertCircle size={16} className="shrink-0" />
              <span className="min-w-0 break-words">{errorMsg}</span>
            </div>
          ) : filteredApplications.length === 0 ? (
            <div
              className={`p-8 sm:p-10 rounded-2xl sm:rounded-3xl border border-dashed text-center space-y-2 ${
                isDark ? 'border-slate-700 bg-slate-800/30' : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <UserCheck size={30} className="mx-auto text-slate-400" />
              <p className={`text-sm font-black ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                {statusFilter === 'pending'
                  ? isBn
                    ? 'কোনো পেন্ডিং অনলাইন আবেদন নেই'
                    : 'No pending online applications'
                  : statusFilter === 'rejected'
                    ? isBn
                      ? 'কোনো বাতিলকৃত আবেদন নেই'
                      : 'No rejected applications'
                    : isBn
                      ? 'কোনো অনলাইন আবেদন পাওয়া যায়নি'
                      : 'No online applications found'}
              </p>
              <p className="text-xs text-slate-400 font-medium leading-relaxed">
                {isBn
                  ? 'উপরের পাবলিক ওয়েবসাইট লিংক শেয়ার করলে নতুন ভর্তি আবেদনগুলো এখানে দেখাবে।'
                  : 'Share your public portal link above to start receiving online applications here.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
              {filteredApplications.map((app) => {
                const isBusy = processingId === app.id;
                const isConfirmingReject = confirmRejectId === app.id;
                const isConfirmingDelete = confirmDeleteId === app.id;
                const className = classesMap[app.class_id] || (isBn ? 'অনির্ধারিত শ্রেণি' : 'Unknown Class');
                const requestedYearId = extractAdmissionSessionId(app);
                const requestedYear = requestedYearId ? yearsMap[requestedYearId] : undefined;

                return (
                  <div
                    key={app.id}
                    className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border space-y-3.5 transition-all flex flex-col justify-between min-w-0 ${
                      isDark
                        ? 'bg-slate-800/70 border-slate-700'
                        : 'bg-slate-50/60 border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-start gap-3 sm:gap-3.5 min-w-0">
                      {isSafeImageSrc(app.photo_url) ? (
                        <img
                          src={app.photo_url!}
                          alt={app.student_name}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 sm:w-13 sm:h-13 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div
                          className={`w-12 h-12 sm:w-13 sm:h-13 rounded-2xl flex items-center justify-center shrink-0 ${
                            isDark ? 'bg-slate-700 text-slate-300' : 'bg-blue-50 text-[#2563EB]'
                          }`}
                        >
                          <User size={20} className="sm:w-[22px] sm:h-[22px]" />
                        </div>
                      )}

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-2">
                          <div className="min-w-0">
                            <h5 className={`text-sm font-black leading-snug break-words ${isDark ? 'text-white' : 'text-slate-900'}`}>
                              {app.student_name}
                            </h5>
                            {(app.name_en || app.student_name_en) && (
                              <p className="text-[11px] font-bold text-slate-400 break-words">
                                {app.name_en || app.student_name_en}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 sm:flex-col sm:items-end sm:gap-0.5 sm:text-right shrink-0">
                            <span
                              className={`text-[11px] font-black px-2 py-0.5 sm:p-0 rounded-lg sm:rounded-none ${
                                isDark
                                  ? 'bg-blue-500/15 sm:bg-transparent text-blue-400'
                                  : 'bg-blue-50 sm:bg-transparent text-[#2563EB]'
                              }`}
                            >
                              {className}
                            </span>
                            {requestedYear?.year_name && (
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 sm:p-0 rounded-lg sm:rounded-none ${
                                  requestedYear.status && requestedYear.status !== 'active'
                                    ? isDark
                                      ? 'bg-amber-500/15 sm:bg-transparent text-amber-400'
                                      : 'bg-amber-50 sm:bg-transparent text-amber-600'
                                    : isDark
                                      ? 'bg-emerald-500/15 sm:bg-transparent text-emerald-400'
                                      : 'bg-emerald-50 sm:bg-transparent text-emerald-600'
                                }`}
                              >
                                {isBn ? `সেশন: ${requestedYear.year_name}` : `Session: ${requestedYear.year_name}`}
                              </span>
                            )}
                            {app.status !== 'pending' && (
                              <span
                                className={`text-[10px] font-black ${
                                  app.status === 'approved'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {app.status === 'approved'
                                  ? isBn
                                    ? 'ভর্তি অনুমোদিত'
                                    : 'Approved'
                                  : isBn
                                    ? 'বাতিলকৃত'
                                    : 'Rejected'}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          {app.father_name && (
                            <span className="break-words">
                              {isBn ? 'পিতা:' : 'Father:'} {app.father_name}
                            </span>
                          )}
                          {(() => {
                            const mName = extractAdmissionMotherName(app);
                            return mName ? (
                              <span className="break-words">
                                {isBn ? 'মাতা:' : 'Mother:'} {mName}
                              </span>
                            ) : null;
                          })()}
                          <a
                            href={`tel:${app.guardian_phone}`}
                            className="inline-flex items-center gap-1 text-[#059669] dark:text-emerald-400 hover:underline tabular-nums"
                          >
                            <Phone size={12} />
                            <span>{app.guardian_phone}</span>
                          </a>
                          {app.date_of_birth && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Calendar size={12} />
                              <span>{isBn ? toBnDigit(app.date_of_birth) : app.date_of_birth}</span>
                            </span>
                          )}
                        </div>

                        {(app.address || app.previous_institution) && (
                          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {app.address && (
                              <div className="flex items-start gap-1">
                                <MapPin size={11} className="shrink-0 text-slate-400 mt-0.5" />
                                <span className="break-words">{app.address}</span>
                              </div>
                            )}
                            {app.previous_institution && (
                              <div className="flex items-start gap-1">
                                <Building2 size={11} className="shrink-0 text-slate-400 mt-0.5" />
                                <span className="break-words">
                                  {isBn ? 'পূর্ববর্তী প্রতিষ্ঠান:' : 'Previous:'} {app.previous_institution}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {app.created_at && (
                          <div className="mt-1.5 text-[10px] font-bold text-slate-400 tabular-nums">
                            {isBn ? 'আবেদনের তারিখ:' : 'Applied:'} {formatDateBn(app.created_at, isBn)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="pt-3 border-t border-slate-200/70 dark:border-slate-700/70 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
                      {app.status === 'pending' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleApprove(app)}
                          className="w-full sm:w-auto sm:flex-1 sm:min-w-[140px] h-10 px-3.5 rounded-xl bg-[#059669] hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {isBusy ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <UserCheck size={15} />
                          )}
                          <span>{isBn ? '১-ক্লিকে ভর্তি অ্যাপ্রুভ' : 'Approve & Admit'}</span>
                        </button>
                      )}

                      <div
                        className={`${
                          app.status === 'pending'
                            ? 'grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto'
                            : 'flex items-center justify-end gap-2 w-full sm:w-auto sm:ml-auto'
                        }`}
                      >
                        {app.status === 'pending' &&
                          (isConfirmingReject ? (
                            <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReject(app)}
                                className="flex-1 sm:flex-initial h-10 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer whitespace-nowrap"
                              >
                                {isBn ? 'নিশ্চিত বাতিল' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmRejectId(null)}
                                className={`h-10 px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                                  isDark
                                    ? 'bg-slate-900 border-slate-700 text-slate-300'
                                    : 'bg-slate-100 border-slate-200 text-slate-600'
                                }`}
                              >
                                {isBn ? 'না' : 'No'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setConfirmRejectId(app.id);
                              }}
                              className={`h-10 px-3 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                                isDark
                                  ? 'bg-amber-950/30 border-amber-800/60 text-amber-300 hover:bg-amber-950/60'
                                  : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                              }`}
                            >
                              <XCircle size={15} />
                              <span>{isBn ? 'বাতিল' : 'Reject'}</span>
                            </button>
                          ))}

                        {/* Permanent Delete Button */}
                        {isConfirmingDelete ? (
                          <div className={`${app.status === 'pending' ? 'col-span-2 sm:col-span-1' : 'w-full sm:w-auto'} flex items-center gap-1.5`}>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteApplication(app)}
                              className="flex-1 sm:flex-initial h-10 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer whitespace-nowrap"
                            >
                              {isBn ? 'নিশ্চিত ডিলিট' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className={`h-10 px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                                isDark
                                  ? 'bg-slate-900 border-slate-700 text-slate-300'
                                  : 'bg-slate-100 border-slate-200 text-slate-600'
                              }`}
                            >
                              {isBn ? 'না' : 'No'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmRejectId(null);
                              setConfirmDeleteId(app.id);
                            }}
                            className={`${
                              app.status !== 'pending' ? 'w-full sm:w-auto' : ''
                            } h-10 px-3 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                              isDark
                                ? 'bg-rose-950/30 border-rose-800/60 text-rose-300 hover:bg-rose-950/60'
                                : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                            }`}
                          >
                            <Trash2 size={14} />
                            <span>{isBn ? 'ডিলিট' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PublicSiteManager;
