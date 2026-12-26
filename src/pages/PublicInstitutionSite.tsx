import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  GraduationCap,
  Home,
  Image as ImageIcon,
  Info,
  Landmark,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Menu,
  Phone,
  Quote,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { toBnDigit } from 'utils/calendarUtils';
import PublicMarksheetModal, {
  PublicMarksheetHandle,
  PublicResultData,
} from '../components/public/PublicMarksheetModal';

type ThemePreset = 'madrasah_classic' | 'madrasah_noor' | 'academic_modern' | 'academic_vibrant';

export interface PublicOnlinePaymentConfig {
  enabled: boolean;
  title?: string;
  instruction?: string;
  enable_trx_form?: boolean;
  bkash_number?: string;
  bkash_type?: 'personal' | 'merchant' | 'agent';
  nagad_number?: string;
  nagad_type?: 'personal' | 'merchant' | 'agent';
  rocket_number?: string;
  rocket_type?: 'personal' | 'merchant' | 'agent';
  bank_details?: string;
}

interface PublicInstitution {
  id: string;
  name: string;
  address: string;
  phone: string;
  contact_email: string;
  logo_url: string;
  institute_code: string;
  institution_type: string;
  public_site: {
    slug?: string;
    theme_preset?: ThemePreset;
    english_name?: string;
    tagline?: string;
    about?: string;
    ticker_text?: string;
    banner_text?: string;
    admission_open?: boolean;
    admission_note?: string;
    established_year?: string;
    office_hours?: string;
    principal_name?: string;
    principal_title?: string;
    principal_message?: string;
    principal_photo_url?: string;
    hero_image_url?: string;
    gallery_urls?: string[];
    facebook_url?: string;
    youtube_url?: string;
    website_url?: string;
    map_url?: string;
    show_student_count?: boolean;
    show_teachers?: boolean;
    result_search_mode?: 'roll' | 'reg_no' | 'reg_or_phone';
    online_payment?: PublicOnlinePaymentConfig;
  };
}

interface PublicClass {
  id: string;
  class_name: string;
}

interface PublicAcademicYear {
  id: string;
  year_name: string;
  status?: string;
  start_date?: string | null;
  end_date?: string | null;
  is_advance?: boolean;
}

interface PublicNotice {
  id: string;
  title: string;
  message: string;
  created_at: string;
}

interface PublicExam {
  id: string;
  exam_name: string;
  exam_year: string;
  class_id?: string | null;
  academic_year_id?: string | null;
  academic_year_name?: string | null;
}

interface PublicTeacher {
  id: string;
  teacher_name: string;
  designation?: string;
  qualification?: string;
  assigned_classes?: string[];
  photo_url?: string;
}

interface PublicBranch {
  id: string;
  name: string;
  address: string;
  phone: string;
  institution_type: string;
  is_main: boolean;
  admission_open: boolean;
  classes: PublicClass[];
  academic_years: PublicAcademicYear[];
}

interface PublicSitePayload {
  institution: PublicInstitution;
  privacy?: {
    show_student_count: boolean;
    show_teachers: boolean;
    result_search_mode: 'roll' | 'reg_no' | 'reg_or_phone';
  };
  classes: PublicClass[];
  academic_years?: PublicAcademicYear[];
  result_academic_years?: PublicAcademicYear[];
  branches?: PublicBranch[];
  notices: PublicNotice[];
  exams: PublicExam[];
  teachers?: PublicTeacher[];
  stats: {
    student_count: number | null;
    teacher_count: number | null;
  };
}

// Result response shape is exported by PublicMarksheetModal (PublicResultData)

interface PublicInstitutionSiteProps {
  code: string;
}

interface SiteCopy {
  defaultTagline: string;
  defaultAbout: string;
  defaultPrincipalTitle: string;
  principalHeading: string;
  teachersHeading: string;
  teachersSubtitle: string;
  teacherFallbackRole: string;
  classesNavLabel: string;
  classesHeading: string;
  classesSubtitle: string;
  classesStatLabel: string;
  classesCountSuffix: string;
  resultClassLabel: string;
  resultSubtitle: string;
  admissionClassLabel: string;
  admissionClassPlaceholder: string;
  previousInstPlaceholder: string;
  gallerySubtitle: string;
  footerFallbackDesc: string;
  campusTag: string;
  classBadges: string[];
  highlights: Array<{
    title: string;
    description: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }>;
  fallbackCampusCards: Array<{
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }>;
}

function getSiteCopy(instType: string, institutionName: string): SiteCopy {
  if (instType === 'school') {
    return {
      defaultTagline:
        'আধুনিক ও মানসম্মত শিক্ষার মাধ্যমে মেধাবী ও সুনাগরিক গড়ে তোলার নির্ভরযোগ্য বিদ্যাপীঠ।',
      defaultAbout: `${institutionName} একটি আধুনিক ও যুগোপযোগী শিক্ষা প্রতিষ্ঠান। অভিজ্ঞ শিক্ষকমণ্ডলীর তত্ত্বাবধানে এখানে সৃজনশীল পাঠদান, বিজ্ঞানচর্চা ও নৈতিক শিক্ষার সমন্বয় ঘটানো হয়।`,
      defaultPrincipalTitle: 'প্রধান শিক্ষক / অধ্যক্ষ',
      principalHeading: 'প্রধান শিক্ষক / অধ্যক্ষের বাণী',
      teachersHeading: 'সম্মানিত শিক্ষকমণ্ডলী',
      teachersSubtitle: 'অভিজ্ঞ ও নিবেদিতপ্রাণ শিক্ষকদের তত্ত্বাবধানে পরিচালিত সৃজনশীল পাঠদান।',
      teacherFallbackRole: 'শিক্ষক',
      classesNavLabel: 'শ্রেণিসমূহ',
      classesHeading: 'শ্রেণি ও শাখাসমূহ',
      classesSubtitle:
        'আমাদের প্রতিষ্ঠানে চালু থাকা সকল শ্রেণি ও শাখা। পছন্দসই শ্রেণিতে ১-ক্লিকে ভর্তি আবেদন করুন।',
      classesStatLabel: 'শ্রেণি ও শাখা',
      classesCountSuffix: 'টি শ্রেণি চালু রয়েছে',
      resultClassLabel: 'শ্রেণি',
      resultSubtitle: 'শ্রেণি, পরীক্ষা ও রোল দিয়ে তাৎক্ষণিক ফলাফল',
      admissionClassLabel: 'ভর্তিচ্ছু শ্রেণি',
      admissionClassPlaceholder: 'শ্রেণি নির্বাচন করুন',
      previousInstPlaceholder: 'পূর্ববর্তী স্কুল বা প্রতিষ্ঠানের নাম',
      gallerySubtitle: 'আমাদের স্কুল ক্যাম্পাস, শ্রেণিকক্ষ ও সহ-শিক্ষা কার্যক্রমের এক ঝলক।',
      footerFallbackDesc: 'আধুনিক ও মানসম্মত শিক্ষার প্রসারে নিবেদিত একটি আদর্শ বিদ্যাপীঠ।',
      campusTag: 'আধুনিক বিদ্যাপীঠ',
      classBadges: ['শ্রেণি', 'একাডেমিক', 'চলমান'],
      highlights: [
        {
          title: 'অভিজ্ঞ শিক্ষকমণ্ডলী',
          description: 'বিষয়ভিত্তিক দক্ষ ও অভিজ্ঞ শিক্ষকদের তত্ত্বাবধানে মানসম্মত ও সৃজনশীল পাঠদান।',
          icon: GraduationCap,
        },
        {
          title: 'আধুনিক শ্রেণিকক্ষ ও বিজ্ঞান ল্যাব',
          description: 'পরিচ্ছন্ন, আলোকিত শ্রেণিকক্ষ এবং ব্যবহারিক বিজ্ঞান ও কম্পিউটার চর্চার সুব্যবস্থা।',
          icon: Building2,
        },
        {
          title: 'ডিজিটাল হাজিরা ও অভিভাবক অ্যাপ',
          description: 'অভিভাবকদের জন্য দৈনিক উপস্থিতি, নোটিশ ও ফলাফলের রিয়েল-টাইম আপডেট।',
          icon: Smartphone,
        },
        {
          title: 'নিয়মিত মূল্যায়ন ও বোর্ড প্রস্তুতি',
          description: 'সাপ্তাহিক ও সাময়িক পরীক্ষার মাধ্যমে প্রতিটি শিক্ষার্থীর ধারাবাহিক অগ্রগতি যাচাই।',
          icon: Award,
        },
      ],
      fallbackCampusCards: [
        {
          title: 'আধুনিক শ্রেণিকক্ষ ও পাঠদান',
          subtitle: 'সৃজনশীল ও মানসম্মত একাডেমিক পরিবেশ',
          icon: BookOpen,
        },
        {
          title: 'বিজ্ঞান ও কম্পিউটার চর্চা',
          subtitle: 'যুগোপযোগী প্রযুক্তি ও ব্যবহারিক শিক্ষা',
          icon: Sparkles,
        },
        {
          title: 'সহ-শিক্ষা ও ক্রীড়া কার্যক্রম',
          subtitle: 'মেধা, সংস্কৃতি ও নেতৃত্বের বিকাশ',
          icon: Award,
        },
        {
          title: 'ডিজিটাল রেজাল্ট ও অভিভাবক পোর্টাল',
          subtitle: 'যেকোনো সময় উপস্থিতি ও ফলাফল যাচাই',
          icon: Smartphone,
        },
      ],
    };
  }

  if (instType === 'kindergarten') {
    return {
      defaultTagline:
        'আনন্দঘন ও নিরাপদ পরিবেশে শিশুদের মেধা, সৃজনশীলতা ও সুপ্ত প্রতিভা বিকাশের আদর্শ শিক্ষালয়।',
      defaultAbout: `${institutionName} শিশুদের মেধা, সৃজনশীলতা ও নৈতিক বিকাশের একটি নিরাপদ ও আনন্দঘন শিক্ষালয়। যত্নশীল শিক্ষকমণ্ডলীর স্নেহময় তত্ত্বাবধানে এখানে আধুনিক পাঠদানের পাশাপাশি সৃজনশীল ও সহ-শিক্ষা কার্যক্রম পরিচালিত হয়।`,
      defaultPrincipalTitle: 'অধ্যক্ষ',
      principalHeading: 'অধ্যক্ষের বাণী',
      teachersHeading: 'যত্নশীল শিক্ষকমণ্ডলী',
      teachersSubtitle: 'স্নেহময় ও দক্ষ শিক্ষকদের নিবিড় যত্নে পরিচালিত শিশুবান্ধব পাঠদান।',
      teacherFallbackRole: 'শিক্ষক',
      classesNavLabel: 'শ্রেণিসমূহ',
      classesHeading: 'প্লে থেকে প্রাথমিক শ্রেণিসমূহ',
      classesSubtitle:
        'শিশুদের উপযোগী সকল শ্রেণি। পছন্দসই শ্রেণিতে ১-ক্লিকে অনলাইন ভর্তি আবেদন করুন।',
      classesStatLabel: 'শ্রেণি',
      classesCountSuffix: 'টি শ্রেণি চালু রয়েছে',
      resultClassLabel: 'শ্রেণি',
      resultSubtitle: 'শ্রেণি, পরীক্ষা ও রোল দিয়ে তাৎক্ষণিক ফলাফল',
      admissionClassLabel: 'ভর্তিচ্ছু শ্রেণি',
      admissionClassPlaceholder: 'শ্রেণি নির্বাচন করুন',
      previousInstPlaceholder: 'পূর্ববর্তী স্কুল বা প্রতিষ্ঠানের নাম',
      gallerySubtitle: 'আমাদের শিশুবান্ধব ক্যাম্পাস ও আনন্দঘন শিক্ষা কার্যক্রমের এক ঝলক।',
      footerFallbackDesc: 'আনন্দঘন ও নিরাপদ পরিবেশে শিশুদের মেধা বিকাশে নিবেদিত একটি আদর্শ শিক্ষালয়।',
      campusTag: 'শিশুবান্ধব শিক্ষালয়',
      classBadges: ['শ্রেণি', 'শিশুবান্ধব', 'চলমান'],
      highlights: [
        {
          title: 'শিশুবান্ধব পাঠদান',
          description: 'খেলাধুলা ও আনন্দঘন পদ্ধতির মাধ্যমে শিশুদের শেখার আগ্রহ তৈরি ও মেধা বিকাশ।',
          icon: GraduationCap,
        },
        {
          title: 'নিরাপদ ও পরিচ্ছন্ন ক্যাম্পাস',
          description: 'শিশুদের জন্য সম্পূর্ণ নিরাপদ, স্বাস্থ্যসম্মত ও সুশৃঙ্খল শিক্ষার পরিবেশ।',
          icon: ShieldCheck,
        },
        {
          title: 'অভিভাবক রিয়েল-টাইম আপডেট',
          description: 'শিশুর দৈনিক উপস্থিতি, নোটিশ ও মূল্যায়ন রিপোর্ট সরাসরি অভিভাবকের মোবাইলে।',
          icon: Smartphone,
        },
        {
          title: 'সৃজনশীল ও সহ-শিক্ষা কার্যক্রম',
          description: 'চিত্রাঙ্কন, আবৃত্তি, হাতের লেখা ও নৈতিক আদব-কায়দার নিয়মিত অনুশীলন।',
          icon: Sparkles,
        },
      ],
      fallbackCampusCards: [
        {
          title: 'শিশুবান্ধব শ্রেণিকক্ষ',
          subtitle: 'আনন্দঘন ও যত্নশীল প্রাথমিক পাঠদান',
          icon: BookOpen,
        },
        {
          title: 'নিরাপদ ও পরিচ্ছন্ন ক্যাম্পাস',
          subtitle: 'শিশুদের সার্বিক নিরাপত্তা ও তত্ত্বাবধান',
          icon: ShieldCheck,
        },
        {
          title: 'সৃজনশীল ও সহ-শিক্ষা কার্যক্রম',
          subtitle: 'চিত্রাঙ্কন, আবৃত্তি ও প্রতিভা বিকাশ',
          icon: Sparkles,
        },
        {
          title: 'অভিভাবক ডিজিটাল পোর্টাল',
          subtitle: 'দৈনিক হাজিরা ও ফলাফলের তাৎক্ষণিক খবর',
          icon: Smartphone,
        },
      ],
    };
  }

  if (instType === 'choching') {
    return {
      defaultTagline:
        'সঠিক গাইডলাইন, নিয়মিত মডেল টেস্ট ও মানসম্মত লেকচারের মাধ্যমে কাঙ্ক্ষিত সাফল্যের বিশ্বস্ত ঠিকানা।',
      defaultAbout: `${institutionName} শিক্ষার্থীদের একাডেমিক ও ভর্তি প্রস্তুতিতে সঠিক গাইডলাইন প্রদানের একটি বিশ্বস্ত একাডেমি। অভিজ্ঞ মেন্টরদের নিয়মিত লেকচার, সাপ্তাহিক মডেল টেস্ট ও ব্যক্তিগত কেয়ারের মাধ্যমে প্রতিটি শিক্ষার্থীর সাফল্য নিশ্চিত করা হয়।`,
      defaultPrincipalTitle: 'পরিচালক',
      principalHeading: 'পরিচালকের বাণী',
      teachersHeading: 'দক্ষ মেন্টর ও শিক্ষকমণ্ডলী',
      teachersSubtitle: 'অভিজ্ঞ মেন্টর ও বিষয়ভিত্তিক দক্ষ শিক্ষকদের সরাসরি তত্ত্বাবধান ও গাইডলাইন।',
      teacherFallbackRole: 'মেন্টর / শিক্ষক',
      classesNavLabel: 'ব্যাচ ও কোর্স',
      classesHeading: 'চালু ব্যাচ ও কোর্সসমূহ',
      classesSubtitle:
        'আমাদের চলমান সকল একাডেমিক ও প্রস্তুতিমূলক ব্যাচ। পছন্দের ব্যাচে ১-ক্লিকে ভর্তি আবেদন করুন।',
      classesStatLabel: 'ব্যাচ ও কোর্স',
      classesCountSuffix: 'টি ব্যাচ / কোর্স চালু রয়েছে',
      resultClassLabel: 'ব্যাচ / কোর্স',
      resultSubtitle: 'ব্যাচ, পরীক্ষা ও রোল দিয়ে তাৎক্ষণিক ফলাফল',
      admissionClassLabel: 'ভর্তিচ্ছু ব্যাচ / কোর্স',
      admissionClassPlaceholder: 'ব্যাচ / কোর্স নির্বাচন করুন',
      previousInstPlaceholder: 'বর্তমান স্কুল বা কলেজের নাম',
      gallerySubtitle: 'আমাদের ক্লাসরুম, সেমিনার ও সফল শিক্ষার্থীদের এক ঝলক।',
      footerFallbackDesc: 'সঠিক গাইডলাইন ও নিয়মিত মূল্যায়নের মাধ্যমে সাফল্য গড়ার বিশ্বস্ত ঠিকানা।',
      campusTag: 'স্মার্ট একাডেমি',
      classBadges: ['ব্যাচ', 'কোর্স', 'ভর্তি চলছে'],
      highlights: [
        {
          title: 'অভিজ্ঞ মেন্টর ও লেকচার',
          description: 'বিষয়ভিত্তিক দক্ষ মেন্টরদের সহজবোধ্য লেকচার ও মানসম্মত লেকচার শিট।',
          icon: GraduationCap,
        },
        {
          title: 'নিয়মিত মডেল টেস্ট ও সল্যুশন',
          description: 'সাপ্তাহিক ও অধ্যায়ভিত্তিক মডেল টেস্ট এবং প্রতিটি প্রশ্নের পূর্ণাঙ্গ সল্যুশন ক্লাস।',
          icon: Award,
        },
        {
          title: 'ডিজিটাল হাজিরা ও SMS রেজাল্ট',
          description: 'প্রতিটি ক্লাসের উপস্থিতি ও পরীক্ষার নম্বর সরাসরি অভিভাবকের মোবাইলে পৌঁছে যায়।',
          icon: Smartphone,
        },
        {
          title: 'ব্যক্তিগত কেয়ার ও গাইডলাইন',
          description: 'দুর্বল শিক্ষার্থীদের জন্য বিশেষ কেয়ার ক্লাস ও একক দিকনির্দেশনা।',
          icon: BookOpen,
        },
      ],
      fallbackCampusCards: [
        {
          title: 'অভিজ্ঞ মেন্টর ও লেকচার',
          subtitle: 'সহজবোধ্য ক্লাস ও সাজানো লেকচার শিট',
          icon: BookOpen,
        },
        {
          title: 'নিয়মিত মডেল টেস্ট ও সল্যুশন',
          subtitle: 'ধারাবাহিক পরীক্ষা ও দুর্বলতা নির্ণয়',
          icon: Award,
        },
        {
          title: 'ব্যক্তিগত কেয়ার ও গাইডলাইন',
          subtitle: 'প্রতিটি শিক্ষার্থীর জন্য নিবিড় তত্ত্বাবধান',
          icon: Sparkles,
        },
        {
          title: 'ডিজিটাল হাজিরা ও SMS রেজাল্ট',
          subtitle: 'অভিভাবকদের জন্য তাৎক্ষণিক অগ্রগতির আপডেট',
          icon: Smartphone,
        },
      ],
    };
  }

  // Default: Madrasah
  return {
    defaultTagline: 'দ্বীনি ও আধুনিক শিক্ষার সমন্বয়ে নৈতিক ও আদর্শ মানুষ গড়ার নির্ভরযোগ্য প্রতিষ্ঠান।',
    defaultAbout: `${institutionName} একটি আদর্শ দ্বীনি ও আধুনিক শিক্ষা প্রতিষ্ঠান। যোগ্য ও অভিজ্ঞ শিক্ষকমণ্ডলীর নিবিড় তত্ত্বাবধানে এখানে কুরআন-হাদিসের সহিহ তালিমের পাশাপাশি সময়োপযোগী সাধারণ শিক্ষা প্রদান করা হয়।`,
    defaultPrincipalTitle: 'মুহতামিম / অধ্যক্ষ',
    principalHeading: 'মুহতামিম / অধ্যক্ষের বাণী',
    teachersHeading: 'সম্মানিত শিক্ষকমণ্ডলী / উস্তাদবৃন্দ',
    teachersSubtitle: 'অভিজ্ঞ আলেম-ওলামা ও নিবেদিতপ্রাণ শিক্ষকদের তত্ত্বাবধানে পরিচালিত পাঠদান।',
    teacherFallbackRole: 'শিক্ষক / উস্তাদ',
    classesNavLabel: 'বিভাগসমূহ',
    classesHeading: 'বিভাগ ও শ্রেণিসমূহ',
    classesSubtitle:
      'আমাদের প্রতিষ্ঠানে চালু থাকা সকল শ্রেণি ও বিভাগ। পছন্দসই বিভাগে ১-ক্লিকে ভর্তি আবেদন করুন।',
    classesStatLabel: 'বিভাগ ও শ্রেণি',
    classesCountSuffix: 'টি শ্রেণি চালু রয়েছে',
    resultClassLabel: 'শ্রেণি / জামাত',
    resultSubtitle: 'শ্রেণি, পরীক্ষা ও রোল দিয়ে তাৎক্ষণিক ফলাফল',
    admissionClassLabel: 'ভর্তিচ্ছু শ্রেণি',
    admissionClassPlaceholder: 'শ্রেণি নির্বাচন করুন',
    previousInstPlaceholder: 'পূর্ববর্তী মাদরাসা বা স্কুলের নাম',
    gallerySubtitle: 'আমাদের মাদরাসা ভবন, শ্রেণিকক্ষ ও শিক্ষা কার্যক্রমের এক ঝলক।',
    footerFallbackDesc: 'দ্বীনি ও আধুনিক শিক্ষার মানোন্নয়নে নিবেদিত একটি আদর্শ শিক্ষা প্রতিষ্ঠান।',
    campusTag: 'ডিজিটাল শিক্ষাঙ্গন',
    classBadges: ['বিভাগ', 'জামাত', 'চলমান'],
    highlights: [
      {
        title: 'মানসম্মত পাঠদান',
        description: 'অভিজ্ঞ আলেম-ওলামা ও দক্ষ শিক্ষকমণ্ডলীর নিবিড় তত্ত্বাবধানে আধুনিক ও দ্বীনি শিক্ষা।',
        icon: GraduationCap,
      },
      {
        title: 'আবাসিক ও অনাবাসিক',
        description: 'শৃঙ্খলাবদ্ধ, নিরাপদ ও মনোরম পরিবেশে আবাসিক ও অনাবাসিক পড়াশোনার সুব্যবস্থা।',
        icon: Home,
      },
      {
        title: 'ডিজিটাল হাজিরা ও অ্যাপ',
        description: 'অভিভাবকদের জন্য দৈনিক উপস্থিতি, নোটিশ ও ফলাফলের রিয়েল-টাইম আপডেট।',
        icon: Smartphone,
      },
      {
        title: 'হিফজ ও নিয়মিত মূল্যায়ন',
        description: 'প্রতিটি শিক্ষার্থীর সাপ্তাহিক ও মাসিক পাঠ-অগ্রগতি এবং নিয়মিত পরীক্ষার মূল্যায়ন।',
        icon: BookOpen,
      },
    ],
    fallbackCampusCards: [
      {
        title: 'মনোরম শ্রেণিকক্ষ ও পাঠদান',
        subtitle: 'নিরিবিলি ও পরিচ্ছন্ন একাডেমিক পরিবেশ',
        icon: BookOpen,
      },
      {
        title: 'আবাসিক ও নৈতিক চরিত্র গঠন',
        subtitle: 'সুন্নাহসম্মত ও শৃঙ্খলাবদ্ধ জীবনযাপন',
        icon: Home,
      },
      {
        title: 'হিফজুল কুরআন ও তাজবীদ',
        subtitle: 'দক্ষ হাফেজ ও কারীদের সরাসরি তত্ত্বাবধান',
        icon: Sparkles,
      },
      {
        title: 'ডিজিটাল রেজাল্ট ও অভিভাবক পোর্টাল',
        subtitle: 'যেকোনো সময় উপস্থিতি ও ফলাফল যাচাই',
        icon: Smartphone,
      },
    ],
  };
}

interface ThemeTokens {
  pageBg: string;
  sectionAltBg: string;
  tickerBg: string;
  tickerBadge: string;
  headerBg: string;
  headerActiveNav: string;
  headerHoverNav: string;
  headerCta: string;
  logoFallbackBg: string;
  headingColor: string;
  accentText: string;
  secondaryAccentText: string;
  highlightIconClasses: string[];
  classIconBg: string;
  classHoverBorder: string;
  classBtn: string;
  classBadgeClasses: string[];
  principalCardBg: string;
  admissionBanner: string;
  admissionSubmitBtn: string;
  fallbackGradients: string[];
  footerBg: string;
  footerChevron: string;
  focusRing: string;
}

function getThemeTokens(theme: ThemePreset): ThemeTokens {
  if (theme === 'madrasah_noor') {
    return {
      pageBg: 'bg-[#FAFAF7] text-slate-900',
      sectionAltBg: 'bg-[#F3F5F0]',
      tickerBg: 'bg-[#022C22] border-emerald-900/70',
      tickerBadge: 'bg-[#D97706] text-white',
      headerBg: 'bg-[#FAFAF7]/95 border-emerald-900/10',
      headerActiveNav: 'text-[#047857]',
      headerHoverNav: 'hover:text-[#047857]',
      headerCta: 'bg-[#065F46] hover:bg-[#064E3B] text-white shadow-emerald-900/20',
      logoFallbackBg: 'from-[#064E3B] to-[#047857]',
      headingColor: 'text-[#064E3B]',
      accentText: 'text-[#047857]',
      secondaryAccentText: 'text-[#B45309]',
      highlightIconClasses: [
        'bg-emerald-50 text-[#047857] border-emerald-200/70',
        'bg-amber-50 text-[#B45309] border-amber-200/70',
        'bg-teal-50 text-teal-700 border-teal-200/70',
        'bg-emerald-50 text-[#065F46] border-emerald-200/70',
      ],
      classIconBg: 'bg-emerald-50 text-[#047857] group-hover:bg-[#047857] group-hover:text-white',
      classHoverBorder: 'hover:border-[#059669]',
      classBtn:
        'bg-[#FAFAF7] border-emerald-200/80 group-hover:border-[#059669] group-hover:bg-emerald-50 text-[#065F46]',
      classBadgeClasses: [
        'text-[#047857]',
        'text-[#B45309]',
        'text-teal-700',
      ],
      principalCardBg: 'bg-gradient-to-br from-[#FFFBEB] via-white to-emerald-50/40 border-amber-200/80',
      admissionBanner: 'from-[#064E3B] via-[#065F46] to-[#047857]',
      admissionSubmitBtn: 'from-[#065F46] to-[#059669] hover:from-[#064E3B] hover:to-[#047857] shadow-emerald-700/20',
      fallbackGradients: [
        'from-[#064E3B] to-[#047857]',
        'from-[#92400E] to-[#D97706]',
        'from-[#0F766E] to-[#065F46]',
        'from-[#1E293B] to-[#064E3B]',
      ],
      footerBg: 'bg-[#022C22]',
      footerChevron: 'text-amber-400',
      focusRing: 'focus:ring-[#059669]',
    };
  }

  if (theme === 'academic_modern') {
    return {
      pageBg: 'bg-[#F8FAFC] text-slate-900',
      sectionAltBg: 'bg-[#F1F5F9]/75',
      tickerBg: 'bg-[#0F172A] border-slate-800',
      tickerBadge: 'bg-[#0284C7] text-white',
      headerBg: 'bg-white/95 border-slate-200/90',
      headerActiveNav: 'text-[#0284C7]',
      headerHoverNav: 'hover:text-[#0284C7]',
      headerCta: 'bg-[#0F172A] hover:bg-[#1E293B] text-white shadow-slate-900/20',
      logoFallbackBg: 'from-[#0F172A] to-[#0284C7]',
      headingColor: 'text-[#0F172A]',
      accentText: 'text-[#0284C7]',
      secondaryAccentText: 'text-[#2563EB]',
      highlightIconClasses: [
        'bg-sky-50 text-[#0284C7] border-sky-200/70',
        'bg-slate-100 text-[#0F172A] border-slate-200',
        'bg-blue-50 text-[#2563EB] border-blue-200/70',
        'bg-cyan-50 text-cyan-700 border-cyan-200/70',
      ],
      classIconBg: 'bg-sky-50 text-[#0284C7] group-hover:bg-[#0284C7] group-hover:text-white',
      classHoverBorder: 'hover:border-[#0284C7]',
      classBtn:
        'bg-slate-50 border-slate-200 group-hover:border-sky-300 group-hover:bg-sky-50 text-[#0284C7]',
      classBadgeClasses: ['text-[#0284C7]', 'text-[#2563EB]', 'text-slate-600'],
      principalCardBg: 'bg-gradient-to-br from-slate-50 via-white to-sky-50/50 border-slate-200',
      admissionBanner: 'from-[#0F172A] via-[#1E293B] to-[#0284C7]',
      admissionSubmitBtn: 'from-[#0284C7] to-[#2563EB] hover:from-[#0369A1] hover:to-[#1D4ED8] shadow-sky-600/20',
      fallbackGradients: [
        'from-[#0F172A] to-[#1E293B]',
        'from-[#0369A1] to-[#0284C7]',
        'from-[#1E3A8A] to-[#2563EB]',
        'from-[#334155] to-[#0F172A]',
      ],
      footerBg: 'bg-[#0F172A]',
      footerChevron: 'text-sky-400',
      focusRing: 'focus:ring-[#0284C7]',
    };
  }

  if (theme === 'academic_vibrant') {
    return {
      pageBg: 'bg-[#F8FAFC] text-slate-900',
      sectionAltBg: 'bg-indigo-50/40',
      tickerBg: 'bg-[#1E1B4B] border-indigo-900/70',
      tickerBadge: 'bg-[#F59E0B] text-slate-950',
      headerBg: 'bg-white/95 border-indigo-100',
      headerActiveNav: 'text-[#4338CA]',
      headerHoverNav: 'hover:text-[#4338CA]',
      headerCta: 'bg-[#4338CA] hover:bg-[#312E81] text-white shadow-indigo-700/25',
      logoFallbackBg: 'from-[#312E81] to-[#0EA5E9]',
      headingColor: 'text-[#1E1B4B]',
      accentText: 'text-[#4338CA]',
      secondaryAccentText: 'text-[#D97706]',
      highlightIconClasses: [
        'bg-indigo-50 text-[#4338CA] border-indigo-200/80',
        'bg-sky-50 text-[#0284C7] border-sky-200/80',
        'bg-amber-50 text-[#D97706] border-amber-200/80',
        'bg-emerald-50 text-[#059669] border-emerald-200/80',
      ],
      classIconBg: 'bg-indigo-50 text-[#4338CA] group-hover:bg-[#4338CA] group-hover:text-white',
      classHoverBorder: 'hover:border-[#4338CA]',
      classBtn:
        'bg-indigo-50/60 border-indigo-100 group-hover:border-indigo-300 group-hover:bg-indigo-100/70 text-[#312E81]',
      classBadgeClasses: ['text-[#4338CA]', 'text-[#0284C7]', 'text-[#D97706]'],
      principalCardBg: 'bg-gradient-to-br from-indigo-50/70 via-white to-amber-50/50 border-indigo-200/70',
      admissionBanner: 'from-[#312E81] via-[#2563EB] to-[#0EA5E9]',
      admissionSubmitBtn: 'from-[#312E81] to-[#2563EB] hover:from-[#1E1B4B] hover:to-[#1D4ED8] shadow-indigo-600/20',
      fallbackGradients: [
        'from-[#312E81] to-[#4338CA]',
        'from-[#0284C7] to-[#0EA5E9]',
        'from-[#B45309] to-[#F59E0B]',
        'from-[#047857] to-[#10B981]',
      ],
      footerBg: 'bg-[#1E1B4B]',
      footerChevron: 'text-amber-400',
      focusRing: 'focus:ring-[#4338CA]',
    };
  }

  // Default: madrasah_classic
  return {
    pageBg: 'bg-[#F8FAFC] text-slate-900',
    sectionAltBg: 'bg-[#F8FAFC]',
    tickerBg: 'bg-[#0B1736] border-slate-800/80',
    tickerBadge: 'bg-[#0F9D6E] text-white',
    headerBg: 'bg-white/95 border-slate-200/80',
    headerActiveNav: 'text-[#1D4ED8]',
    headerHoverNav: 'hover:text-[#1D4ED8]',
    headerCta: 'bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white shadow-blue-700/25',
    logoFallbackBg: 'from-[#1E3A8A] to-[#1D4ED8]',
    headingColor: 'text-[#1E3A8A]',
    accentText: 'text-[#2563EB]',
    secondaryAccentText: 'text-[#059669]',
    highlightIconClasses: [
      'bg-blue-50 text-[#2563EB] border-blue-100',
      'bg-emerald-50 text-[#059669] border-emerald-100',
      'bg-indigo-50 text-[#4F46E5] border-indigo-100',
      'bg-amber-50 text-amber-700 border-amber-100',
    ],
    classIconBg: 'bg-blue-50 text-[#2563EB] group-hover:bg-[#2563EB] group-hover:text-white',
    classHoverBorder: 'hover:border-[#2563EB]',
    classBtn:
      'bg-slate-50 border-slate-200 group-hover:border-blue-200 group-hover:bg-blue-50 text-[#2563EB]',
    classBadgeClasses: ['text-[#2563EB]', 'text-[#4F46E5]', 'text-[#059669]'],
    principalCardBg: 'bg-gradient-to-br from-slate-50 via-white to-blue-50/50 border-blue-100',
    admissionBanner: 'from-[#1E3A8A] via-[#2563EB] to-[#4F46E5]',
    admissionSubmitBtn: 'from-[#059669] to-[#10B981] hover:from-emerald-700 hover:to-emerald-600 shadow-emerald-600/20',
    fallbackGradients: [
      'from-[#1E3A8A] to-[#2563EB]',
      'from-[#059669] to-teal-700',
      'from-[#4F46E5] to-indigo-800',
      'from-[#0F172A] to-slate-800',
    ],
    footerBg: 'bg-[#0F172A]',
    footerChevron: 'text-[#2563EB]',
    focusRing: 'focus:ring-[#2563EB]',
  };
}

function isSafeImageSrc(src?: string | null): boolean {
  if (!src) return false;
  return src.startsWith('https://') || src.startsWith('http://') || src.startsWith('data:image/');
}

function getSafeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function formatBnDate(isoDate?: string | null): string {
  if (!isoDate) return '';
  try {
    const d = new Date(isoDate);
    if (isNaN(d.getTime())) return toBnDigit(isoDate);
    return d.toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return toBnDigit(isoDate);
  }
}

async function compressPhotoUnder70KB(file: File): Promise<{ dataUrl: string; sizeKB: number }> {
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

        let maxDim = 420;
        let quality = 0.82;
        let dataUrl = '';
        let byteSize = Infinity;

        for (let step = 0; step < 8; step++) {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(120, Math.round(img.width * scale));
          const h = Math.max(120, Math.round(img.height * scale));
          canvas.width = w;
          canvas.height = h;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          dataUrl = canvas.toDataURL('image/jpeg', quality);
          const commaIdx = dataUrl.indexOf(',');
          const b64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
          byteSize = Math.ceil((b64.length * 3) / 4);

          if (byteSize <= 70 * 1024) break;

          if (quality > 0.45) {
            quality = Number((quality - 0.12).toFixed(2));
          } else {
            maxDim = Math.round(maxDim * 0.78);
          }
        }

        resolve({ dataUrl, sizeKB: Math.max(1, Math.round(byteSize / 1024)) });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function generateCaptcha() {
  return {
    a: Math.floor(Math.random() * 8) + 2,
    b: Math.floor(Math.random() * 7) + 1,
  };
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  const value = String(text || '').trim();
  if (!value) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatPaymentTypeLabel(type?: string): string {
  const t = String(type || '').toLowerCase();
  if (t === 'merchant') return 'Merchant';
  if (t === 'agent') return 'Agent';
  return 'Personal';
}

const PublicInstitutionSite: React.FC<PublicInstitutionSiteProps> = ({ code }) => {
  const [siteData, setSiteData] = useState<PublicSitePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [activeNav, setActiveNav] = useState<string>('home');

  // Modals
  const [activeNotice, setActiveNotice] = useState<PublicNotice | null>(null);
  const [showWelcomeNoticePopup, setShowWelcomeNoticePopup] = useState<boolean>(false);
  const [welcomeNoticeIdx, setWelcomeNoticeIdx] = useState<number>(0);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Quick Result Checker state
  const [selectedResultYearId, setSelectedResultYearId] = useState<string>('');
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [selectedResultClassId, setSelectedResultClassId] = useState<string>('');
  const [rollInput, setRollInput] = useState<string>('');
  const [checkingResult, setCheckingResult] = useState<boolean>(false);
  const [resultError, setResultError] = useState<string | null>(null);
  const [resultData, setResultData] = useState<PublicResultData | null>(null);
  const [showMarksheetModal, setShowMarksheetModal] = useState<boolean>(false);
  const [downloadingMarksheetLang, setDownloadingMarksheetLang] = useState<'bn' | 'en' | null>(null);
  const marksheetRef = useRef<PublicMarksheetHandle | null>(null);

  // Online Admission Form state
  const [selectedAdmissionBranchId, setSelectedAdmissionBranchId] = useState('');
  const [studentName, setStudentName] = useState('');
  const [studentNameEn, setStudentNameEn] = useState('');
  const [admissionAcademicYearId, setAdmissionAcademicYearId] = useState('');
  const [admissionClassId, setAdmissionClassId] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | ''>('male');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [address, setAddress] = useState('');
  const [previousInstitution, setPreviousInstitution] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string>('');
  const [photoSizeKB, setPhotoSizeKB] = useState<number>(0);
  const [photoCompressing, setPhotoCompressing] = useState<boolean>(false);
  const [captcha, setCaptcha] = useState(() => generateCaptcha());
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedApplication, setSubmittedApplication] = useState<{
    applicationId: string;
    studentName: string;
    className: string;
    academicYearName?: string;
    branchName?: string;
    branchPhone?: string;
  } | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Online Payment System state (1-Tap Copy + Open App + Optional TrxID Confirmation Form)
  const [paymentToast, setPaymentToast] = useState<string | null>(null);
  const [copiedPaymentKey, setCopiedPaymentKey] = useState<string | null>(null);
  const paymentToastTimerRef = useRef<number | null>(null);
  const [showTrxForm, setShowTrxForm] = useState<boolean>(false);
  const [payPayerName, setPayPayerName] = useState<string>('');
  const [payPayerPhone, setPayPayerPhone] = useState<string>('');
  const [payMethod, setPayMethod] = useState<'bKash' | 'Nagad' | 'Rocket' | 'Bank' | ''>('');
  const [payAmount, setPayAmount] = useState<string>('');
  const [payPurpose, setPayPurpose] = useState<string>('মাসিক বেতন');
  const [payTrxId, setPayTrxId] = useState<string>('');
  const [payStudentNote, setPayStudentNote] = useState<string>('');
  const [submittingPayment, setSubmittingPayment] = useState<boolean>(false);
  const [paymentSubmitError, setPaymentSubmitError] = useState<string | null>(null);
  const [paymentSubmitSuccess, setPaymentSubmitSuccess] = useState<string | null>(null);

  const onlinePaymentConfig = siteData?.institution?.public_site?.online_payment;
  const configuredPaymentMethods = useMemo(() => {
    const list: Array<'bKash' | 'Nagad' | 'Rocket' | 'Bank'> = [];
    if (!onlinePaymentConfig?.enabled) return list;
    if ((onlinePaymentConfig.bkash_number || '').trim()) list.push('bKash');
    if ((onlinePaymentConfig.nagad_number || '').trim()) list.push('Nagad');
    if ((onlinePaymentConfig.rocket_number || '').trim()) list.push('Rocket');
    if ((onlinePaymentConfig.bank_details || '').trim()) list.push('Bank');
    return list;
  }, [onlinePaymentConfig]);

  const hasOnlinePayment = Boolean(
    onlinePaymentConfig?.enabled && configuredPaymentMethods.length > 0
  );

  useEffect(() => {
    if (configuredPaymentMethods.length > 0 && (!payMethod || !configuredPaymentMethods.includes(payMethod))) {
      setPayMethod(configuredPaymentMethods[0]);
    }
  }, [configuredPaymentMethods, payMethod]);

  useEffect(() => {
    return () => {
      if (paymentToastTimerRef.current) {
        window.clearTimeout(paymentToastTimerRef.current);
      }
    };
  }, []);

  const showPaymentToast = useCallback((msg: string) => {
    setPaymentToast(msg);
    if (paymentToastTimerRef.current) {
      window.clearTimeout(paymentToastTimerRef.current);
    }
    paymentToastTimerRef.current = window.setTimeout(() => {
      setPaymentToast(null);
    }, 4200);
  }, []);

  const handleCopyPaymentValue = useCallback(
    async (key: string, value: string, labelBn: string) => {
      const cleaned = value.trim();
      if (!cleaned) return;
      await copyTextToClipboard(cleaned);
      setCopiedPaymentKey(key);
      window.setTimeout(() => {
        setCopiedPaymentKey((prev) => (prev === key ? null : prev));
      }, 2200);
      showPaymentToast(`${labelBn} কপি হয়েছে (${cleaned})`);
    },
    [showPaymentToast]
  );

  const handleOpenPaymentApp = useCallback(
    async (provider: 'bKash' | 'Nagad' | 'Rocket', rawNumber: string) => {
      const number = rawNumber.trim();
      if (!number) return;
      await copyTextToClipboard(number);
      setCopiedPaymentKey(provider);
      window.setTimeout(() => {
        setCopiedPaymentKey((prev) => (prev === provider ? null : prev));
      }, 2400);

      const appNameBn =
        provider === 'bKash' ? 'বিকাশ' : provider === 'Nagad' ? 'নগদ' : 'রকেট';
      showPaymentToast(`নাম্বার কপি হয়েছে (${number}) — ${appNameBn} অ্যাপে পেস্ট করে টাকা পাঠান`);

      const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
      const isAndroid = /android/i.test(ua);
      const isIos = /iphone|ipad|ipod/i.test(ua);

      if (isAndroid) {
        const pkg =
          provider === 'bKash'
            ? 'com.bKash.customerapp'
            : provider === 'Nagad'
              ? 'com.konasl.nagad'
              : 'com.dbbl.mbs.apps.main';
        window.location.href = `intent://#Intent;package=${pkg};end`;
      } else if (isIos && provider === 'bKash') {
        try {
          const link = document.createElement('a');
          link.href = 'bkash://';
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          window.setTimeout(() => {
            if (link.parentNode) link.parentNode.removeChild(link);
          }, 500);
        } catch {
          // Stay on page gracefully if scheme cannot be invoked
        }
      }
      // On desktop browsers: never navigate to intent:// or custom scheme; clipboard copy + toast is sufficient
    },
    [showPaymentToast]
  );

  const handleSubmitPaymentNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentSubmitError(null);
    const instId = siteData?.institution?.id || '';
    if (!instId) return;

    const cleanName = payPayerName.trim();
    const cleanPhone = payPayerPhone.trim();
    const parsedAmount = Number(payAmount.replace(/[^\d.]/g, ''));

    if (cleanName.length < 2) {
      setPaymentSubmitError('অনুগ্রহ করে আপনার নাম লিখুন।');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setPaymentSubmitError('অনুগ্রহ করে সঠিক মোবাইল নম্বর লিখুন (১১ ডিজিট)।');
      return;
    }
    if (!payMethod) {
      setPaymentSubmitError('পেমেন্ট মাধ্যম নির্বাচন করুন।');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setPaymentSubmitError('অনুগ্রহ করে সঠিক টাকার পরিমাণ লিখুন।');
      return;
    }

    setSubmittingPayment(true);
    try {
      const res = await fetch('/api/public-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit_payment_notice',
          institution_id: instId,
          payer_name: cleanName,
          payer_phone: cleanPhone,
          method: payMethod,
          amount: parsedAmount,
          purpose: payPurpose,
          trx_id: payTrxId.trim(),
          student_note: payStudentNote.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'পেমেন্ট তথ্য জমা দেওয়া যায়নি।');
      }
      setPaymentSubmitSuccess(json?.message || 'আপনার পেমেন্ট তথ্য সফলভাবে জমা হয়েছে।');
      setPayPayerName('');
      setPayPayerPhone('');
      setPayAmount('');
      setPayTrxId('');
      setPayStudentNote('');
    } catch (err: any) {
      setPaymentSubmitError(err?.message || 'পেমেন্ট তথ্য জমা দিতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setSubmittingPayment(false);
    }
  };

  // Unlock native mobile & desktop scrolling while this public page is mounted
  useEffect(() => {
    document.documentElement.classList.add('public-site-scroll');
    return () => {
      document.documentElement.classList.remove('public-site-scroll');
    };
  }, []);

  const fetchSite = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setLoadErrorCode(null);
    try {
      const res = await fetch(
        `/api/public-site?code=${encodeURIComponent(code)}&_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      const json = await res.json();
      if (!res.ok) {
        if (json?.code) setLoadErrorCode(String(json.code));
        throw new Error(json?.error || 'প্রতিষ্ঠানের তথ্য লোড করা যায়নি।');
      }
      setSiteData(json);
      if (json?.institution?.name) {
        const fetchedEn = String(json?.institution?.public_site?.english_name || '').trim();
        document.title = `${json.institution.name}${fetchedEn ? ` | ${fetchedEn}` : ''}`;
      }
      if (json?.institution?.id) {
        setSelectedAdmissionBranchId((prev) =>
          prev && Array.isArray(json?.branches) && json.branches.some((b: any) => b.id === prev)
            ? prev
            : json.institution.id
        );
      }
      if (json?.classes?.length > 0) {
        setSelectedResultClassId((prev) => prev || json.classes[0].id);
        setAdmissionClassId((prev) => prev || json.classes[0].id);
      }
      if (json?.exams?.length > 0) {
        setSelectedExamId((prev) => prev || json.exams[0].id);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'নেটওয়ার্ক ত্রুটি হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    fetchSite();
  }, [fetchSite]);

  // Show Welcome Notice Popup once per session per institution (re-shows if a newer notice is published)
  useEffect(() => {
    if (!siteData?.institution?.id || !Array.isArray(siteData?.notices) || siteData.notices.length === 0) return;
    const latestNoticeId = siteData.notices[0]?.id;
    if (!latestNoticeId) return;
    const storageKey = `deenora_notice_popup_seen_${siteData.institution.id}`;
    try {
      const seenId = sessionStorage.getItem(storageKey);
      if (seenId !== latestNoticeId) {
        setWelcomeNoticeIdx(0);
        setShowWelcomeNoticePopup(true);
        sessionStorage.setItem(storageKey, latestNoticeId);
      }
    } catch {
      setWelcomeNoticeIdx(0);
      setShowWelcomeNoticePopup(true);
    }
  }, [siteData?.institution?.id, siteData?.notices]);

  const allBranches = useMemo(() => {
    return Array.isArray(siteData?.branches) ? siteData.branches : [];
  }, [siteData?.branches]);

  const hasMultipleBranches = allBranches.length > 1;

  const activeAdmissionBranch = useMemo(() => {
    if (allBranches.length === 0) return null;
    return (
      allBranches.find((b) => b.id === selectedAdmissionBranchId) ||
      allBranches.find((b) => b.id === siteData?.institution?.id) ||
      allBranches[0]
    );
  }, [allBranches, selectedAdmissionBranchId, siteData?.institution?.id]);

  const admissionTargetInstitutionId = activeAdmissionBranch?.id || siteData?.institution?.id || '';
  const admissionClasses = useMemo(() => {
    if (activeAdmissionBranch) return activeAdmissionBranch.classes || [];
    return siteData?.classes || [];
  }, [activeAdmissionBranch, siteData?.classes]);

  const admissionAcademicYears = useMemo(() => {
    if (activeAdmissionBranch) return activeAdmissionBranch.academic_years || [];
    return siteData?.academic_years || [];
  }, [activeAdmissionBranch, siteData?.academic_years]);

  const isSelectedBranchAdmissionOpen = activeAdmissionBranch
    ? activeAdmissionBranch.admission_open !== false
    : siteData?.institution?.public_site?.admission_open !== false;

  const anyBranchAdmissionOpen = useMemo(() => {
    if (!hasMultipleBranches) return isSelectedBranchAdmissionOpen;
    return allBranches.some((b) => b.admission_open !== false);
  }, [hasMultipleBranches, allBranches, isSelectedBranchAdmissionOpen]);

  const handleSelectAdmissionBranch = useCallback(
    (branchId: string) => {
      if (!branchId || branchId === selectedAdmissionBranchId) return;
      setSelectedAdmissionBranchId(branchId);
      setAdmissionClassId('');
      setAdmissionAcademicYearId('');
      setSubmitError(null);
      setSubmittedApplication(null);
    },
    [selectedAdmissionBranchId]
  );

  const manualYearSelectionRef = useRef<boolean>(false);

  const knownAcademicYearIds = useMemo(() => {
    const rawYears = Array.isArray(siteData?.result_academic_years)
      ? siteData.result_academic_years
      : [];
    return new Set<string>(
      rawYears.filter((y) => Boolean(y?.id)).map((y) => String(y.id))
    );
  }, [siteData?.result_academic_years]);

  const resultYearOptions = useMemo(() => {
    const exams = Array.isArray(siteData?.exams) ? siteData.exams : [];
    const rawYears = Array.isArray(siteData?.result_academic_years)
      ? siteData.result_academic_years
      : [];

    const options: Array<{
      key: string;
      label: string;
      status?: string;
      hasExams: boolean;
      yearName?: string;
      examYear?: string;
    }> = [];

    const matchedExamIds = new Set<string>();

    for (const y of rawYears) {
      if (!y?.id) continue;
      const yName = String(y.year_name || '').trim();
      const matching = exams.filter((ex) => {
        if (ex.academic_year_id) {
          return String(ex.academic_year_id) === String(y.id);
        }
        return Boolean(ex.exam_year && yName && yName.includes(String(ex.exam_year).trim()));
      });
      matching.forEach((ex) => matchedExamIds.add(String(ex.id)));
      options.push({
        key: String(y.id),
        label: toBnDigit(yName || 'শিক্ষাবর্ষ'),
        status: y.status,
        hasExams: matching.length > 0,
        yearName: yName,
      });
    }

    // Add fallback year buckets for any legacy/orphaned exams not mapped to an existing academic_years row
    const unmatchedYears = new Set<string>();
    for (const ex of exams) {
      if (matchedExamIds.has(String(ex.id))) continue;
      const yr = String(ex.exam_year || '').trim();
      if (yr) unmatchedYears.add(yr);
    }

    Array.from(unmatchedYears)
      .sort((a, b) => b.localeCompare(a))
      .forEach((yr) => {
        options.push({
          key: `year:${yr}`,
          label: toBnDigit(yr),
          hasExams: true,
          examYear: yr,
        });
      });

    return options;
  }, [siteData?.exams, siteData?.result_academic_years]);

  const getExamsForYearAndClass = useCallback(
    (yearKey: string, classId: string) => {
      const exams = Array.isArray(siteData?.exams) ? siteData.exams : [];
      if (exams.length === 0) return [];

      let yearFiltered = exams;
      if (yearKey && yearKey !== 'all') {
        if (yearKey.startsWith('year:')) {
          const targetYr = yearKey.slice(5);
          yearFiltered = exams.filter((ex) => {
            const hasKnownAyId = Boolean(
              ex.academic_year_id && knownAcademicYearIds.has(String(ex.academic_year_id))
            );
            return !hasKnownAyId && String(ex.exam_year || '').trim() === targetYr;
          });
        } else {
          const selectedYearOpt = resultYearOptions.find((o) => o.key === yearKey);
          const yName = selectedYearOpt?.yearName || '';
          yearFiltered = exams.filter((ex) => {
            if (ex.academic_year_id) {
              return String(ex.academic_year_id) === String(yearKey);
            }
            return Boolean(ex.exam_year && yName && yName.includes(String(ex.exam_year).trim()));
          });
        }
      }

      if (!classId) return yearFiltered;
      return yearFiltered.filter((ex) => !ex.class_id || ex.class_id === classId);
    },
    [siteData?.exams, knownAcademicYearIds, resultYearOptions]
  );

  useEffect(() => {
    if (resultYearOptions.length === 0) {
      if (selectedResultYearId !== '') setSelectedResultYearId('');
      return;
    }

    const isStillValid =
      selectedResultYearId === 'all' ||
      resultYearOptions.some((opt) => opt.key === selectedResultYearId);

    const pickBestYearForClass = (classId: string): string => {
      if (classId) {
        const bestForClass = resultYearOptions.find(
          (opt) => getExamsForYearAndClass(opt.key, classId).length > 0
        );
        if (bestForClass) return bestForClass.key;
        if (getExamsForYearAndClass('all', classId).length > 0) {
          return 'all';
        }
      }
      const latestWithExams = resultYearOptions.find((opt) => opt.hasExams);
      const activeOpt = resultYearOptions.find((opt) => opt.status === 'active');
      return latestWithExams?.key || activeOpt?.key || resultYearOptions[0].key;
    };

    if (!isStillValid) {
      setSelectedResultYearId(pickBestYearForClass(selectedResultClassId));
      return;
    }

    // Auto-switch year when class changes or on initial load if current year has 0 exams for that class,
    // without overriding explicit manual শিক্ষাবর্ষ selection.
    if (!manualYearSelectionRef.current && selectedResultClassId) {
      const currentMatches = getExamsForYearAndClass(selectedResultYearId, selectedResultClassId);
      if (currentMatches.length === 0) {
        const fallbackForClass = resultYearOptions.find(
          (opt) => getExamsForYearAndClass(opt.key, selectedResultClassId).length > 0
        );
        if (fallbackForClass && fallbackForClass.key !== selectedResultYearId) {
          setSelectedResultYearId(fallbackForClass.key);
        } else if (
          !fallbackForClass &&
          selectedResultYearId !== 'all' &&
          getExamsForYearAndClass('all', selectedResultClassId).length > 0
        ) {
          setSelectedResultYearId('all');
        }
      }
    }
  }, [resultYearOptions, selectedResultYearId, selectedResultClassId, getExamsForYearAndClass]);

  const filteredExams = useMemo(
    () => getExamsForYearAndClass(selectedResultYearId, selectedResultClassId),
    [getExamsForYearAndClass, selectedResultYearId, selectedResultClassId]
  );

  useEffect(() => {
    if (filteredExams.length === 0) {
      if (selectedExamId !== '') setSelectedExamId('');
      return;
    }
    if (!filteredExams.some((e) => e.id === selectedExamId)) {
      setSelectedExamId(filteredExams[0].id);
    }
  }, [filteredExams, selectedExamId]);

  useEffect(() => {
    const instName = String(siteData?.institution?.name || '').trim();
    if (!instName) return;
    const enName = String(siteData?.institution?.public_site?.english_name || '').trim();
    document.title = `${instName}${enName ? ` | ${enName}` : ''}`;
  }, [siteData?.institution?.name, siteData?.institution?.public_site?.english_name]);

  const scrollToSection = useCallback((id: string) => {
    setMobileMenuOpen(false);
    setActiveNav(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const activeResultSearchMode: 'roll' | 'reg_no' | 'reg_or_phone' =
    siteData?.privacy?.result_search_mode === 'reg_no' ||
    siteData?.privacy?.result_search_mode === 'reg_or_phone'
      ? siteData.privacy.result_search_mode
      : siteData?.institution?.public_site?.result_search_mode === 'reg_no' ||
          siteData?.institution?.public_site?.result_search_mode === 'reg_or_phone'
        ? siteData.institution.public_site.result_search_mode
        : 'roll';

  const handleCheckResult = async (e: React.FormEvent) => {
    e.preventDefault();
    setResultError(null);
    setResultData(null);
    setShowMarksheetModal(false);

    const trimmedInput = rollInput.trim();
    if (!selectedExamId || !selectedResultClassId || !trimmedInput) {
      if (activeResultSearchMode === 'reg_no') {
        setResultError('পরীক্ষা, শ্রেণি এবং সঠিক রেজিস্ট্রেশন নম্বর প্রদান করুন।');
      } else if (activeResultSearchMode === 'reg_or_phone') {
        setResultError('পরীক্ষা, শ্রেণি এবং রেজিস্ট্রেশন বা মোবাইল নম্বর প্রদান করুন।');
      } else {
        setResultError('পরীক্ষা, শ্রেণি এবং রোল নম্বর প্রদান করুন।');
      }
      return;
    }

    setCheckingResult(true);
    try {
      const qs = new URLSearchParams({
        action: 'result',
        code,
        examId: selectedExamId,
        classId: selectedResultClassId,
      });
      if (activeResultSearchMode === 'reg_no') {
        qs.set('reg_no', trimmedInput);
      } else if (activeResultSearchMode === 'reg_or_phone') {
        qs.set('reg_no', trimmedInput);
        qs.set('phone', trimmedInput);
        qs.set('query', trimmedInput);
      } else {
        qs.set('roll', trimmedInput);
      }
      const res = await fetch(`/api/public-site?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'ফলাফল পাওয়া যায়নি।');
      }
      setResultData(json);
      setShowMarksheetModal(true);
    } catch (err: any) {
      setResultError(err?.message || 'ফলাফল অনুসন্ধানে সমস্যা হয়েছে।');
    } finally {
      setCheckingResult(false);
    }
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setSubmitError('শুধুমাত্র ছবি (JPG/PNG/WebP) আপলোড করুন।');
      return;
    }
    setSubmitError(null);
    setPhotoCompressing(true);
    try {
      const { dataUrl, sizeKB } = await compressPhotoUnder70KB(file);
      setPhotoDataUrl(dataUrl);
      setPhotoSizeKB(sizeKB);
    } catch (err: any) {
      setSubmitError(err?.message || 'ছবি প্রসেস করতে সমস্যা হয়েছে।');
    } finally {
      setPhotoCompressing(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleSubmitAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!admissionTargetInstitutionId) return;
    setSubmitError(null);

    if (!isSelectedBranchAdmissionOpen) {
      setSubmitError('নির্বাচিত শাখায় বর্তমানে অনলাইন ভর্তি আবেদন বন্ধ রয়েছে।');
      return;
    }

    if (admissionAcademicYears.length > 0 && !admissionAcademicYearId) {
      setSubmitError('অনুগ্রহ করে ভর্তিচ্ছু শিক্ষাবর্ষ (সেশন) নির্বাচন করুন।');
      return;
    }
    if (!studentName.trim() || studentName.trim().length < 2) {
      setSubmitError('শিক্ষার্থীর নাম সঠিকভাবে লিখুন।');
      return;
    }
    if (!admissionClassId || !admissionClasses.some((c) => c.id === admissionClassId)) {
      setSubmitError('ভর্তিচ্ছু শ্রেণি নির্বাচন করুন।');
      return;
    }
    const cleanPhone = guardianPhone.trim();
    if (!cleanPhone || cleanPhone.replace(/[^\d০-৯]/g, '').length < 10) {
      setSubmitError('অভিভাবকের সঠিক মোবাইল নম্বর দিন।');
      return;
    }
    if (!captchaAnswer.trim()) {
      setSubmitError('অনুগ্রহ করে নিচের যোগফলটি লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/public-site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit_admission',
          institution_id: admissionTargetInstitutionId,
          academic_year_id: admissionAcademicYearId || '',
          class_id: admissionClassId,
          student_name: studentName.trim(),
          student_name_en: studentNameEn.trim(),
          date_of_birth: dateOfBirth,
          gender,
          father_name: fatherName.trim(),
          mother_name: motherName.trim(),
          guardian_phone: cleanPhone,
          address: address.trim(),
          previous_institution: previousInstitution.trim(),
          photo_url: photoDataUrl || '',
          captchaA: captcha.a,
          captchaB: captcha.b,
          captchaAnswer: captchaAnswer.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'আবেদন জমা দেওয়া যায়নি।');
      }

      const matchedClass = admissionClasses.find((c) => c.id === admissionClassId);
      const matchedYear = admissionAcademicYears.find((y) => y.id === admissionAcademicYearId);
      setSubmittedApplication({
        applicationId: json.applicationId || '',
        studentName: studentName.trim(),
        className: matchedClass?.class_name || '',
        academicYearName: matchedYear?.year_name || '',
        branchName: hasMultipleBranches ? activeAdmissionBranch?.name || '' : '',
        branchPhone: activeAdmissionBranch?.phone || siteData?.institution?.phone || '',
      });
    } catch (err: any) {
      setSubmitError(err?.message || 'আবেদন জমা দিতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      setCaptcha(generateCaptcha());
      setCaptchaAnswer('');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAdmissionForm = () => {
    setSubmittedApplication(null);
    setAdmissionAcademicYearId('');
    setStudentName('');
    setStudentNameEn('');
    setDateOfBirth('');
    setGender('male');
    setFatherName('');
    setMotherName('');
    setGuardianPhone('');
    setAddress('');
    setPreviousInstitution('');
    setPhotoDataUrl('');
    setPhotoSizeKB(0);
    setCaptcha(generateCaptcha());
    setCaptchaAnswer('');
    setSubmitError(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-[#F8FAFC] flex flex-col items-center justify-center p-6 font-noto">
        <div className="w-12 h-12 rounded-2xl bg-[#1E3A8A]/10 flex items-center justify-center mb-4">
          <Loader2 className="w-6 h-6 text-[#2563EB] animate-spin" />
        </div>
        <p className="text-sm font-bold text-slate-600">প্রতিষ্ঠানের ওয়েবসাইট লোড হচ্ছে...</p>
      </div>
    );
  }

  if (loadError || !siteData) {
    return (
      <div className="min-h-screen w-full bg-[#F8FAFC] flex flex-col items-center justify-between p-6 font-noto">
        <div className="flex-1 flex items-center justify-center w-full">
          <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 p-8 text-center shadow-sm space-y-4">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${
                loadErrorCode === 'SITE_DISABLED'
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-rose-50 text-rose-600'
              }`}
            >
              <AlertCircle size={28} />
            </div>
            <h1 className="text-xl font-black text-slate-900">
              {loadErrorCode === 'SITE_DISABLED'
                ? 'পাবলিক ওয়েবসাইট চালু নেই'
                : 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি'}
            </h1>
            <p className="text-sm text-slate-500 font-medium leading-relaxed">{loadError}</p>
            <button
              type="button"
              onClick={fetchSite}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-sm font-bold transition-colors cursor-pointer"
            >
              <RefreshCw size={16} />
              <span>আবার চেষ্টা করুন</span>
            </button>
          </div>
        </div>
        <footer className="w-full pt-6 text-center text-xs text-slate-500">
          <a
            href="https://tech.deenora.app/"
            target="_blank"
            rel="noopener"
            className="hover:text-slate-700 transition-colors"
          >
            Powered by Deenora (দিনোরা) — শিক্ষাপ্রতিষ্ঠান ম্যানেজমেন্ট সফটওয়্যার
          </a>
        </footer>
      </div>
    );
  }

  const {
    institution,
    classes,
    academic_years: academicYears = [],
    notices,
    exams,
    teachers = [],
    stats,
  } = siteData;
  const ps = institution.public_site || {};
  const showStudentCount =
    siteData.privacy?.show_student_count !== false &&
    ps.show_student_count !== false &&
    stats?.student_count !== null &&
    stats?.student_count !== undefined;
  const showTeachers =
    siteData.privacy?.show_teachers !== false && ps.show_teachers !== false;
  const visibleTeachers = showTeachers ? teachers : [];
  const visibleStatCount = (showStudentCount ? 1 : 0) + (showTeachers ? 1 : 0) + 1;
  const statsGridColsClass =
    visibleStatCount === 3 ? 'grid-cols-3' : visibleStatCount === 2 ? 'grid-cols-2' : 'grid-cols-1';
  const vibrantStatsGridClass =
    visibleStatCount === 3
      ? 'grid-cols-3 lg:grid-cols-1'
      : visibleStatCount === 2
        ? 'grid-cols-2 lg:grid-cols-1'
        : 'grid-cols-1';

  const instType = institution.institution_type || 'madrasah';
  const activeTheme: ThemePreset =
    instType === 'madrasah'
      ? ps.theme_preset === 'madrasah_noor'
        ? 'madrasah_noor'
        : 'madrasah_classic'
      : ps.theme_preset === 'academic_vibrant'
        ? 'academic_vibrant'
        : 'academic_modern';

  const copy = getSiteCopy(instType, institution.name);
  const tokens = getThemeTokens(activeTheme);

  const navItems = [
    { id: 'home', label: 'হোম' },
    { id: 'about', label: 'পরিচিতি' },
    { id: 'departments', label: copy.classesNavLabel },
    ...(showTeachers && visibleTeachers.length > 0 ? [{ id: 'teachers', label: 'শিক্ষকমণ্ডলী' }] : []),
    { id: 'gallery', label: 'গ্যালারি' },
    ...(hasOnlinePayment ? [{ id: 'payment', label: 'পেমেন্ট' }] : []),
    { id: 'contact', label: 'যোগাযোগ' },
  ];

  const hasSafeLogo = isSafeImageSrc(institution.logo_url) && !logoError;
  const headerAddress = (institution.address || '').trim();
  const isAdmissionOpen = hasMultipleBranches ? anyBranchAdmissionOpen : ps.admission_open !== false;
  const admissionNote = (ps.admission_note || '').trim();
  const aboutText = (ps.about || '').trim();
  const englishName = (ps.english_name || '').trim();
  const establishedYear = (ps.established_year || '').trim();
  const officeHours = (ps.office_hours || '').trim();
  const tickerText =
    (ps.ticker_text || '').trim() ||
    notices[0]?.title ||
    (isAdmissionOpen
      ? 'অনলাইন ভর্তি কার্যক্রম চলছে — ঘরে বসেই আবেদন করুন'
      : 'প্রতিষ্ঠানের অফিসিয়াল পোর্টালে স্বাগতম');

  const heroImageUrl = isSafeImageSrc(ps.hero_image_url) ? ps.hero_image_url!.trim() : '';
  const principalName = (ps.principal_name || '').trim();
  const principalTitle = (ps.principal_title || '').trim() || copy.defaultPrincipalTitle;
  const principalMessage = (ps.principal_message || '').trim();
  const principalPhotoUrl = isSafeImageSrc(ps.principal_photo_url)
    ? ps.principal_photo_url!.trim()
    : '';
  const galleryUrls = Array.isArray(ps.gallery_urls)
    ? ps.gallery_urls.filter((u) => isSafeImageSrc(u)).slice(0, 12)
    : [];

  const facebookUrl = getSafeExternalUrl(ps.facebook_url);
  const youtubeUrl = getSafeExternalUrl(ps.youtube_url);
  const mapUrl = getSafeExternalUrl(ps.map_url);
  const googleMapFallbackUrl =
    mapUrl ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      [institution.name, institution.address].filter(Boolean).join(' ')
    )}`;

  const resultPercentage =
    resultData && resultData.max_total > 0
      ? Math.round((resultData.total_marks / resultData.max_total) * 100)
      : 0;

  // Shared Instant Result Checker Widget (compact mode for split hero, wide mode for banner templates)
  const renderResultChecker = (layout: 'compact' | 'wide') => {
    const isNoor = activeTheme === 'madrasah_noor';
    const isVibrant = activeTheme === 'academic_vibrant';
    const isModern = activeTheme === 'academic_modern';

    const btnClass = isNoor
      ? 'bg-[#065F46] hover:bg-[#064E3B] text-white'
      : isVibrant
        ? 'bg-[#4338CA] hover:bg-[#312E81] text-white'
        : isModern
          ? 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
          : 'bg-[#059669] hover:bg-emerald-700 text-white';

    const iconWrapClass = isNoor
      ? 'bg-amber-50 border-amber-200/80 text-[#B45309]'
      : isVibrant
        ? 'bg-indigo-50 border-indigo-200/80 text-[#4338CA]'
        : isModern
          ? 'bg-sky-50 border-sky-200/80 text-[#0284C7]'
          : 'bg-emerald-50 border-emerald-100 text-[#059669]';

    return (
      <div
        id="results"
        className={`scroll-mt-20 bg-white rounded-3xl border shadow-lg shadow-slate-900/5 p-5 sm:p-6 space-y-4 ${
          isNoor
            ? 'border-emerald-900/15'
            : isVibrant
              ? 'border-indigo-200/80'
              : 'border-slate-200/90'
        }`}
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconWrapClass}`}>
              <Award size={18} />
            </div>
            <div>
              <h2 className={`text-sm sm:text-base font-black ${tokens.headingColor}`}>
                অনলাইন রেজাল্ট চেকার
              </h2>
              <p className="text-[11px] text-slate-500 font-medium">
                {activeResultSearchMode === 'reg_no'
                  ? 'শ্রেণি, পরীক্ষা ও রেজিস্ট্রেশন নম্বর দিয়ে নিরাপদ ফলাফল'
                  : activeResultSearchMode === 'reg_or_phone'
                    ? 'শ্রেণি, পরীক্ষা ও রেজিঃ/মোবাইল নম্বর দিয়ে নিরাপদ ফলাফল'
                    : copy.resultSubtitle}
              </p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleCheckResult}
          className={
            layout === 'wide'
              ? resultYearOptions.length > 0
                ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end'
                : 'grid grid-cols-1 md:grid-cols-12 gap-3 items-end'
              : 'space-y-3'
          }
        >
          {resultYearOptions.length > 0 && (
            <div className={layout === 'wide' ? 'lg:col-span-2' : ''}>
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                শিক্ষাবর্ষ
              </label>
              <select
                value={selectedResultYearId}
                onChange={(e) => {
                  manualYearSelectionRef.current = true;
                  setSelectedResultYearId(e.target.value);
                  setResultData(null);
                  setResultError(null);
                }}
                className={`w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-bold text-slate-800 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
              >
                {resultYearOptions.map((yr) => (
                  <option key={yr.key} value={yr.key}>
                    {yr.label}
                  </option>
                ))}
                {resultYearOptions.length > 1 && (
                  <option value="all">সকল শিক্ষাবর্ষ</option>
                )}
              </select>
            </div>
          )}

          <div className={layout === 'wide' ? (resultYearOptions.length > 0 ? 'lg:col-span-3' : 'md:col-span-4') : ''}>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              {copy.resultClassLabel}
            </label>
            <select
              value={selectedResultClassId}
              onChange={(e) => {
                manualYearSelectionRef.current = false;
                setSelectedResultClassId(e.target.value);
                setResultData(null);
                setResultError(null);
              }}
              className={`w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-bold text-slate-800 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
            >
              {classes.length === 0 ? (
                <option value="">কোনো শ্রেণি পাওয়া যায়নি</option>
              ) : (
                classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.class_name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className={layout === 'wide' ? (resultYearOptions.length > 0 ? 'lg:col-span-3' : 'md:col-span-4') : ''}>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              পরীক্ষা নির্বাচন করুন
            </label>
            <select
              value={selectedExamId}
              onChange={(e) => {
                setSelectedExamId(e.target.value);
                setResultData(null);
                setResultError(null);
              }}
              disabled={filteredExams.length === 0}
              className={`w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-bold text-slate-800 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all disabled:opacity-60`}
            >
              {filteredExams.length === 0 ? (
                <option value="">
                  {selectedResultYearId && selectedResultYearId !== 'all'
                    ? 'এই শিক্ষাবর্ষে পরীক্ষা প্রকাশিত নয়'
                    : 'পরীক্ষা প্রকাশিত নয়'}
                </option>
              ) : (
                filteredExams.map((ex) => {
                  const yearBadge = ex.academic_year_name || ex.exam_year;
                  return (
                    <option key={ex.id} value={ex.id}>
                      {ex.exam_name}
                      {yearBadge ? ` (${toBnDigit(yearBadge)})` : ''}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div className={layout === 'wide' ? (resultYearOptions.length > 0 ? 'sm:col-span-2 lg:col-span-4' : 'md:col-span-4') : ''}>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">
              {activeResultSearchMode === 'reg_no'
                ? 'রেজিস্ট্রেশন নম্বর'
                : activeResultSearchMode === 'reg_or_phone'
                  ? 'রেজিস্ট্রেশন নম্বর বা মোবাইল নম্বর'
                  : 'রোল নম্বর'}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode={activeResultSearchMode === 'roll' ? 'numeric' : 'text'}
                value={rollInput}
                onChange={(e) => setRollInput(e.target.value)}
                placeholder={
                  activeResultSearchMode === 'reg_no'
                    ? 'যেমন: 5001 বা রেজিঃ নম্বর লিখুন'
                    : activeResultSearchMode === 'reg_or_phone'
                      ? 'রেজিঃ নম্বর অথবা অভিভাবকের মোবাইল নম্বর লিখুন'
                      : 'রোল নম্বর (যেমন: ১)'
                }
                className={`flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-bold text-slate-800 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white tabular-nums transition-all`}
              />
              <button
                type="submit"
                disabled={checkingResult || exams.length === 0}
                className={`h-10 px-4 rounded-xl text-xs sm:text-sm font-black inline-flex items-center gap-1.5 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap ${btnClass}`}
              >
                {checkingResult ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                <span>রেজাল্ট</span>
              </button>
            </div>
          </div>
        </form>

        {resultError && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" />
            <span>{resultError}</span>
          </div>
        )}

        {resultData && (() => {
          const isDiv =
            resultData.result_system === 'division' || resultData.result_engine === 'befaq';
          const pctDisplay = Number.isFinite(resultData.percentage)
            ? resultData.percentage
            : resultPercentage;

          return (
            <div className="pt-3 border-t border-slate-100 space-y-3 animate-in fade-in duration-200">
              <div
                className={`p-3.5 sm:p-4 rounded-2xl border space-y-3 ${
                  resultData.is_passed
                    ? 'bg-emerald-50/60 border-emerald-200/80'
                    : 'bg-rose-50/60 border-rose-200/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className={`text-sm sm:text-base font-black truncate ${tokens.headingColor}`}>
                        {resultData.student_name}
                      </h4>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                          resultData.is_passed
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                        }`}
                      >
                        {resultData.is_passed ? (
                          <CheckCircle2 size={11} />
                        ) : (
                          <XCircle size={11} />
                        )}
                        {resultData.is_passed ? 'কৃতকার্য (PASSED)' : 'অকৃতকার্য (FAILED)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 font-bold tabular-nums mt-0.5">
                      {resultData.class_name} · রোল: {toBnDigit(resultData.roll)}
                      {resultData.exam_name ? ` · ${resultData.exam_name}` : ''}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="px-2.5 py-2 rounded-xl bg-white border border-slate-200/80 text-center">
                    <div className="text-[10px] font-bold text-slate-500">মোট নম্বর</div>
                    <div className="text-xs sm:text-sm font-black text-slate-900 tabular-nums mt-0.5">
                      {toBnDigit(resultData.total_marks)} / {toBnDigit(resultData.max_total)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-xl bg-white border border-slate-200/80 text-center">
                    <div className="text-[10px] font-bold text-slate-500">
                      {isDiv ? 'বিভাগ / মান' : 'জিপিএ / গ্রেড'}
                    </div>
                    <div
                      className={`text-xs sm:text-sm font-black tabular-nums mt-0.5 ${
                        resultData.is_passed ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {isDiv
                        ? resultData.division
                        : `${toBnDigit(resultData.gpa)} (${resultData.overall_grade})`}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded-xl bg-white border border-slate-200/80 text-center">
                    <div className="text-[10px] font-bold text-slate-500">
                      {resultData.merit_position ? 'মেধাক্রম' : 'শতকরা'}
                    </div>
                    <div className="text-xs sm:text-sm font-black text-slate-900 tabular-nums mt-0.5">
                      {resultData.merit_position
                        ? `${toBnDigit(resultData.merit_position)} তম`
                        : `${toBnDigit(pctDisplay)}%`}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowMarksheetModal(true)}
                    className={`w-full sm:flex-1 sm:min-w-[130px] h-9 px-3 rounded-xl text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer ${btnClass}`}
                  >
                    <Eye size={14} />
                    <span>মার্কশিট দেখুন</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => marksheetRef.current?.downloadPdf('bn')}
                    disabled={Boolean(downloadingMarksheetLang)}
                    className="flex-1 min-w-[115px] h-9 px-3 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingMarksheetLang === 'bn' ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Download size={14} />
                    )}
                    <span>{downloadingMarksheetLang === 'bn' ? 'তৈরি হচ্ছে...' : 'বাংলা PDF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => marksheetRef.current?.downloadPdf('en')}
                    disabled={Boolean(downloadingMarksheetLang)}
                    className="flex-1 min-w-[115px] h-9 px-3 rounded-xl bg-white hover:bg-blue-50 text-blue-800 border border-blue-300 text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingMarksheetLang === 'en' ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Download size={14} />
                    )}
                    <span>{downloadingMarksheetLang === 'en' ? 'Generating...' : 'English PDF'}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    );
  };

  return (
    <div className={`min-h-screen w-full font-noto overflow-x-clip ${tokens.pageBg}`}>
      {/* Section 1A — Slim Dark Notice Ticker Bar */}
      <div className={`w-full text-white text-xs py-2 px-3 sm:px-6 border-b ${tokens.tickerBg}`}>
        <div className="max-w-6xl mx-auto flex items-center justify-center">
          <button
            type="button"
            onClick={() => (notices[0] ? setActiveNotice(notices[0]) : scrollToSection('notices'))}
            className="inline-flex items-center justify-center gap-2 sm:gap-2.5 min-w-0 max-w-full group cursor-pointer"
          >
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-black shrink-0 ${tokens.tickerBadge}`}>
              নোটিশ
            </span>
            <span className="truncate text-[12px] sm:text-[13px] font-medium text-white/95 group-hover:text-white transition-colors">
              {tickerText}
            </span>
          </button>
        </div>
      </div>

      {/* Section 1B — Minimal Clean Single-Row Glass Navbar */}
      <header className={`sticky top-0 z-50 backdrop-blur-md border-b shadow-[0_6px_24px_-12px_rgba(15,23,42,0.12)] ${tokens.headerBg}`}>
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-2.5 lg:py-3 flex items-center justify-between gap-2.5 lg:gap-6">
          {/* Brand Zone */}
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('home');
            }}
            className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 lg:flex-initial lg:max-w-[320px]"
          >
            {hasSafeLogo ? (
              <img
                src={institution.logo_url}
                alt={institution.name}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full object-cover border border-slate-200/90 bg-white shrink-0 shadow-xs"
              />
            ) : (
              <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-gradient-to-br ${tokens.logoFallbackBg} text-white flex items-center justify-center shrink-0 shadow-xs`}>
                <GraduationCap size={20} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <span className="block text-[13.5px] sm:text-[15px] font-extrabold text-[#0F172A] leading-[1.2] line-clamp-2">
                {institution.name}
              </span>
              {headerAddress && (
                <span className={`mt-0.5 block text-[10.5px] sm:text-[11.5px] font-bold leading-tight truncate ${tokens.secondaryAccentText}`}>
                  {headerAddress}
                </span>
              )}
            </div>
          </a>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-6 text-[14px] font-bold">
            {navItems.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(item.id);
                }}
                className={`transition-colors whitespace-nowrap shrink-0 py-1 ${
                  activeNav === item.id
                    ? tokens.headerActiveNav
                    : `text-slate-800 ${tokens.headerHoverNav}`
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Primary CTA + Mobile Hamburger Menu */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('admission')}
              className={`h-9 sm:h-10 px-4 sm:px-5 rounded-xl text-[13px] sm:text-sm font-bold shadow-sm active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer inline-flex items-center justify-center ${tokens.headerCta}`}
            >
              <span className="sm:hidden">ভর্তি</span>
              <span className="hidden sm:inline">অনলাইন ভর্তি</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="মেনু"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden w-9 h-9 rounded-xl border border-slate-200/90 bg-white text-slate-700 hover:text-slate-900 shadow-2xs inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {/* Mobile Quick Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200/80 bg-white/95 backdrop-blur-md">
            <div className="max-w-6xl mx-auto px-4 py-3 grid grid-cols-3 gap-2">
              {navItems.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection(item.id);
                  }}
                  className={`h-10 px-3 rounded-xl text-xs font-black flex items-center justify-center transition-colors whitespace-nowrap ${
                    activeNav === item.id
                      ? `bg-slate-100 ${tokens.headerActiveNav}`
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700'
                  }`}
                >
                  {item.label}
                </a>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* ===================================================================== */}
      {/* SECTION 2: 4 DISTINCT TEMPLATE HEROES + INSTANT RESULT CHECKER        */}
      {/* ===================================================================== */}

      {/* TEMPLATE 1: MADRASAH CLASSIC (Royal Blue + Emerald Split Hero + Arch Motif) */}
      {activeTheme === 'madrasah_classic' && (
        <section
          id="home"
          className="relative w-full overflow-hidden bg-gradient-to-br from-slate-50 via-blue-50/60 to-indigo-50/70 border-b border-slate-200/70 scroll-mt-16"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-blue-200/30 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -left-24 w-80 h-80 rounded-full bg-emerald-200/25 blur-3xl"
          />

          <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
              {/* Left Column */}
              <div className="lg:col-span-7 space-y-5 sm:space-y-6">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-x-3 gap-y-1.5 text-xs font-bold text-slate-600">
                  <span className={isAdmissionOpen ? 'text-[#059669] font-black' : 'text-amber-700 font-black'}>
                    {isAdmissionOpen ? 'অনলাইন ভর্তি চলছে' : 'ভর্তি বর্তমানে বন্ধ'}
                  </span>
                  {establishedYear && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-[#1E3A8A]">স্থাপিত: {toBnDigit(establishedYear)}</span>
                    </>
                  )}
                  {institution.address && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="inline-flex items-center gap-1 truncate max-w-xs">
                        <MapPin size={13} className="text-[#2563EB] shrink-0" />
                        <span className="truncate">{institution.address}</span>
                      </span>
                    </>
                  )}
                </div>

                <h1
                  className="text-center lg:text-left text-3xl sm:text-4xl lg:text-[2.75rem] font-black leading-[1.18] tracking-tight text-[#0F172A]"
                  style={{ textWrap: 'balance' }}
                >
                  {institution.name}
                </h1>

                {englishName && (
                  <p className="text-center lg:text-left text-sm sm:text-base font-bold text-[#1E3A8A]/80 tracking-wide -mt-2">
                    {englishName}
                  </p>
                )}

                <p className="text-center lg:text-left mx-auto lg:mx-0 text-sm sm:text-base lg:text-lg text-slate-600 leading-relaxed max-w-2xl font-medium">
                  {ps.tagline || copy.defaultTagline}
                </p>

                <div className="flex flex-col sm:flex-row sm:flex-wrap items-center justify-center lg:justify-start gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => scrollToSection('admission')}
                    className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white font-black text-sm inline-flex items-center gap-2 shadow-lg shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <UserPlus size={18} />
                    <span>{isAdmissionOpen ? 'অনলাইন ভর্তি আবেদন' : 'ভর্তি তথ্য দেখুন'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('notices')}
                    className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[#1E3A8A] font-black text-sm inline-flex items-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Bell size={18} className="text-[#059669]" />
                    <span>নোটিশ দেখুন</span>
                  </button>
                </div>

                {/* Compact Stats */}
                <div className={`pt-2 grid ${statsGridColsClass} gap-2.5 sm:gap-4 max-w-xl mx-auto lg:mx-0`}>
                  {showStudentCount && (
                    <div className="rounded-2xl bg-white border border-slate-200/80 p-3 sm:p-4 shadow-xs text-center sm:text-left">
                      <div className="flex items-center justify-center sm:justify-between gap-2">
                        <span className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#1E3A8A]">
                          {toBnDigit(stats.student_count ?? 0)}+
                        </span>
                        <Users size={17} className="hidden sm:block text-[#2563EB] shrink-0" />
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                        মোট শিক্ষার্থী
                      </div>
                    </div>
                  )}
                  {showTeachers && (
                    <div className="rounded-2xl bg-white border border-slate-200/80 p-3 sm:p-4 shadow-xs text-center sm:text-left">
                      <div className="flex items-center justify-center sm:justify-between gap-2">
                        <span className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#059669]">
                          {toBnDigit(stats.teacher_count ?? 0)}+
                        </span>
                        <GraduationCap size={17} className="hidden sm:block text-[#10B981] shrink-0" />
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                        অভিজ্ঞ শিক্ষক
                      </div>
                    </div>
                  )}
                  <div className="rounded-2xl bg-white border border-slate-200/80 p-3 sm:p-4 shadow-xs text-center sm:text-left">
                    <div className="flex items-center justify-center sm:justify-between gap-2">
                      <span className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#4F46E5]">
                        {toBnDigit(classes.length)}
                      </span>
                      <BookOpen size={17} className="hidden sm:block text-[#4F46E5] shrink-0" />
                    </div>
                    <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                      {copy.classesStatLabel}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Campus Card (Islamic Arch SVG) + Result Checker */}
              <div className="lg:col-span-5 space-y-4">
                <div className="relative rounded-3xl overflow-hidden border border-slate-200/80 shadow-xl shadow-blue-950/10 bg-white">
                  {heroImageUrl ? (
                    <div className="relative aspect-[16/10] w-full bg-slate-100">
                      <img
                        src={heroImageUrl}
                        alt={institution.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/25 to-transparent" />
                      <div className="absolute bottom-3.5 left-4 right-4 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 text-white">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-emerald-300">অফিসিয়াল ক্যাম্পাস</p>
                          <p className="text-sm font-black leading-snug line-clamp-2 sm:truncate">
                            {institution.name}
                          </p>
                        </div>
                        {institution.phone && (
                          <a
                            href={`tel:${institution.phone}`}
                            className="self-start sm:self-auto h-8 px-3 rounded-xl bg-white/95 hover:bg-white text-[#1E3A8A] text-xs font-black inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-sm"
                          >
                            <Phone size={12} className="text-[#059669]" />
                            <span className="tabular-nums">কল করুন</span>
                          </a>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="relative p-6 sm:p-7 bg-gradient-to-br from-[#1E3A8A] via-[#2563EB] to-[#059669] text-white overflow-hidden">
                      <svg
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.14]"
                        xmlns="http://www.w3.org/2000/svg"
                        preserveAspectRatio="xMidYMid slice"
                        viewBox="0 0 400 240"
                      >
                        <defs>
                          <pattern id="hero-card-arch" width="80" height="100" patternUnits="userSpaceOnUse">
                            <path
                              d="M40 10 C60 28 72 50 72 95 L8 95 C8 50 20 28 40 10 Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.2"
                            />
                          </pattern>
                        </defs>
                        <rect width="100%" height="100%" fill="url(#hero-card-arch)" />
                      </svg>
                      <div className="relative z-10 space-y-4">
                        <div className="text-xs font-black text-emerald-200 inline-flex items-center gap-1.5">
                          <ShieldCheck size={14} />
                          <span>{copy.campusTag}</span>
                        </div>
                        <div>
                          <h2 className="text-lg sm:text-xl font-black leading-snug">{institution.name}</h2>
                          {institution.address && (
                            <p className="text-xs text-blue-100/90 mt-1 flex items-start gap-1.5 leading-relaxed">
                              <MapPin size={13} className="shrink-0 mt-0.5 text-emerald-300" />
                              <span>{institution.address}</span>
                            </p>
                          )}
                        </div>
                        {institution.phone && (
                          <div className="pt-1 flex flex-wrap items-center gap-2.5">
                            <a
                              href={`tel:${institution.phone}`}
                              className="h-9 px-4 rounded-xl bg-white hover:bg-emerald-50 text-[#1E3A8A] text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition-colors"
                            >
                              <Phone size={13} className="text-[#059669]" />
                              <span className="tabular-nums">{institution.phone}</span>
                            </a>
                            {officeHours && (
                              <span className="text-[11px] font-bold text-blue-100 inline-flex items-center gap-1">
                                <Clock size={12} className="text-emerald-300" />
                                <span>{officeHours}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {renderResultChecker('compact')}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TEMPLATE 2: MADRASAH NOOR (Deep Emerald & Warm Gold Centered Architectural Banner + Floating Stats + Result Bar) */}
      {activeTheme === 'madrasah_noor' && (
        <section id="home" className="relative w-full scroll-mt-16 pb-10 sm:pb-12">
          <div className="relative w-full overflow-hidden bg-gradient-to-br from-[#064E3B] via-[#065F46] to-[#047857] text-white pt-12 pb-20 sm:pt-16 sm:pb-24">
            {heroImageUrl && (
              <>
                <img
                  src={heroImageUrl}
                  alt={institution.name}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-25"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-[#022C22]/80 via-[#064E3B]/75 to-[#064E3B]/95" />
              </>
            )}

            {/* Geometric 8-Point Islamic Star Lattice SVG */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.11] text-amber-300"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <pattern id="noor-star-lattice" width="96" height="96" patternUnits="userSpaceOnUse">
                  <polygon
                    points="48,10 59,37 86,48 59,59 48,86 37,59 10,48 37,37"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1"
                  />
                  <rect
                    x="28"
                    y="28"
                    width="40"
                    height="40"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="0.7"
                  />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#noor-star-lattice)" />
            </svg>

            <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-5">
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-bold text-amber-200">
                <span>{isAdmissionOpen ? 'অনলাইন ভর্তি চলছে' : 'ভর্তি বর্তমানে বন্ধ'}</span>
                {establishedYear && (
                  <>
                    <span aria-hidden="true" className="text-emerald-400/60">·</span>
                    <span>স্থাপিত: {toBnDigit(establishedYear)}</span>
                  </>
                )}
                {institution.address && (
                  <>
                    <span aria-hidden="true" className="text-emerald-400/60">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-100">
                      <MapPin size={12} className="text-amber-300 shrink-0" />
                      <span>{institution.address}</span>
                    </span>
                  </>
                )}
              </div>

              <h1
                className="text-3xl sm:text-4xl lg:text-5xl font-black leading-[1.18] tracking-tight text-white mx-auto max-w-3xl"
                style={{ textWrap: 'balance' }}
              >
                {institution.name}
              </h1>

              {englishName && (
                <p className="text-sm sm:text-base font-bold text-amber-200/95 tracking-wide mx-auto max-w-2xl -mt-1.5">
                  {englishName}
                </p>
              )}

              <p className="text-sm sm:text-base lg:text-lg text-emerald-50/90 leading-relaxed max-w-2xl mx-auto font-medium">
                {ps.tagline || copy.defaultTagline}
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('admission')}
                  className="w-full sm:w-auto justify-center h-12 px-7 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white font-black text-sm inline-flex items-center gap-2 shadow-lg shadow-black/20 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <UserPlus size={18} />
                  <span>{isAdmissionOpen ? 'অনলাইন ভর্তি আবেদন' : 'ভর্তি তথ্য দেখুন'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('notices')}
                  className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 text-white font-black text-sm inline-flex items-center gap-2 backdrop-blur-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Bell size={17} className="text-amber-300" />
                  <span>নোটিশ বোর্ড</span>
                </button>
                {institution.phone && (
                  <a
                    href={`tel:${institution.phone}`}
                    className="w-full sm:w-auto justify-center h-12 px-5 rounded-xl bg-white text-[#064E3B] hover:bg-amber-50 font-black text-sm inline-flex items-center gap-2 shadow-sm transition-colors whitespace-nowrap"
                  >
                    <Phone size={15} className="text-[#D97706]" />
                    <span className="tabular-nums">{institution.phone}</span>
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Overlapping Floating Glass 3-Stat Strip + Sleek Wide Result Checker */}
          <div className="relative z-20 max-w-5xl mx-auto px-4 sm:px-6 -mt-12 space-y-5">
            <div className={`grid ${statsGridColsClass} gap-2.5 sm:gap-4 p-3 sm:p-4 rounded-3xl bg-white/95 backdrop-blur-md border border-amber-200/80 shadow-xl shadow-emerald-950/10`}>
              {showStudentCount && (
                <div className="p-2.5 sm:p-4 rounded-2xl bg-[#FAFAF7] border border-emerald-100 text-center">
                  <div className="text-xl sm:text-3xl font-black text-[#064E3B] tabular-nums leading-none">
                    {toBnDigit(stats.student_count ?? 0)}+
                  </div>
                  <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1.5">
                    মোট শিক্ষার্থী
                  </div>
                </div>
              )}
              {showTeachers && (
                <div className="p-2.5 sm:p-4 rounded-2xl bg-[#FFFBEB]/80 border border-amber-200/70 text-center">
                  <div className="text-xl sm:text-3xl font-black text-[#B45309] tabular-nums leading-none">
                    {toBnDigit(stats.teacher_count ?? 0)}+
                  </div>
                  <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1.5">
                    অভিজ্ঞ শিক্ষক
                  </div>
                </div>
              )}
              <div className="p-2.5 sm:p-4 rounded-2xl bg-[#FAFAF7] border border-emerald-100 text-center">
                <div className="text-xl sm:text-3xl font-black text-[#047857] tabular-nums leading-none">
                  {toBnDigit(classes.length)}
                </div>
                <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1.5">
                  {copy.classesStatLabel}
                </div>
              </div>
            </div>

            {renderResultChecker('wide')}
          </div>
        </section>
      )}

      {/* TEMPLATE 3: ACADEMIC MODERN (Clean Navy & Royal Blue Dot-Grid Split Hero — NO Islamic Arch) */}
      {activeTheme === 'academic_modern' && (
        <section
          id="home"
          className="relative w-full overflow-hidden bg-[#F8FAFC] border-b border-slate-200/80 scroll-mt-16"
          style={{
            backgroundImage: 'radial-gradient(rgba(15, 23, 42, 0.08) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
              {/* Left Column */}
              <div className="lg:col-span-7 space-y-5 sm:space-y-6">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-x-3 gap-y-1.5 text-xs font-bold text-slate-600">
                  <span className={isAdmissionOpen ? 'text-[#0284C7] font-black' : 'text-amber-700 font-black'}>
                    {isAdmissionOpen ? 'অনলাইন ভর্তি চলছে' : 'ভর্তি বর্তমানে বন্ধ'}
                  </span>
                  {establishedYear && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">/</span>
                      <span className="text-slate-800">স্থাপিত: {toBnDigit(establishedYear)}</span>
                    </>
                  )}
                  {institution.address && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">/</span>
                      <span className="inline-flex items-center gap-1 truncate max-w-xs">
                        <MapPin size={13} className="text-[#0284C7] shrink-0" />
                        <span className="truncate">{institution.address}</span>
                      </span>
                    </>
                  )}
                </div>

                <h1
                  className="text-center lg:text-left text-3xl sm:text-4xl lg:text-[2.75rem] font-black leading-[1.16] tracking-tight text-[#0F172A]"
                  style={{ textWrap: 'balance' }}
                >
                  {institution.name}
                </h1>

                {englishName && (
                  <p className="text-center lg:text-left text-sm sm:text-base font-bold text-[#0284C7] tracking-wide -mt-2">
                    {englishName}
                  </p>
                )}

                <p className="text-center lg:text-left mx-auto lg:mx-0 text-sm sm:text-base lg:text-lg text-slate-600 leading-relaxed max-w-2xl font-medium">
                  {ps.tagline || copy.defaultTagline}
                </p>

                <div className="flex flex-col sm:flex-row sm:flex-wrap items-center justify-center lg:justify-start gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => scrollToSection('admission')}
                    className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white font-black text-sm inline-flex items-center gap-2 shadow-lg shadow-slate-900/15 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <UserPlus size={18} />
                    <span>{isAdmissionOpen ? 'অনলাইন ভর্তি আবেদন' : 'ভর্তি তথ্য দেখুন'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('notices')}
                    className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-[#0F172A] font-black text-sm inline-flex items-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Bell size={18} className="text-[#0284C7]" />
                    <span>নোটিশ বোর্ড</span>
                  </button>
                </div>

                {/* Structured Horizontal KPI Bar */}
                <div className={`pt-2 grid ${statsGridColsClass} divide-x divide-slate-200 rounded-2xl bg-white border border-slate-200/90 shadow-xs max-w-xl mx-auto lg:mx-0 overflow-hidden`}>
                  {showStudentCount && (
                    <div className="p-3.5 sm:p-4 text-center sm:text-left">
                      <div className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#0F172A]">
                        {toBnDigit(stats.student_count ?? 0)}+
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                        মোট শিক্ষার্থী
                      </div>
                    </div>
                  )}
                  {showTeachers && (
                    <div className="p-3.5 sm:p-4 text-center sm:text-left">
                      <div className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#0284C7]">
                        {toBnDigit(stats.teacher_count ?? 0)}+
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                        অভিজ্ঞ শিক্ষক
                      </div>
                    </div>
                  )}
                  <div className="p-3.5 sm:p-4 text-center sm:text-left">
                    <div className="text-lg sm:text-2xl font-black tabular-nums leading-none text-[#2563EB]">
                      {toBnDigit(classes.length)}
                    </div>
                    <div className="text-[11px] sm:text-xs font-bold text-slate-500 mt-1.5">
                      {copy.classesStatLabel}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Clean Geometric Campus Card + Result Checker */}
              <div className="lg:col-span-5 space-y-4">
                <div className="relative rounded-3xl overflow-hidden border border-slate-200/90 shadow-xl shadow-slate-900/10 bg-white">
                  {heroImageUrl ? (
                    <div className="relative aspect-[16/10] w-full bg-slate-100">
                      <img
                        src={heroImageUrl}
                        alt={institution.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/20 to-transparent" />
                      <div className="absolute bottom-3.5 left-4 right-4 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 text-white">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-sky-300">{copy.campusTag}</p>
                          <p className="text-sm font-black leading-snug line-clamp-2 sm:truncate">
                            {institution.name}
                          </p>
                        </div>
                        {institution.phone && (
                          <a
                            href={`tel:${institution.phone}`}
                            className="self-start sm:self-auto h-8 px-3 rounded-xl bg-white hover:bg-sky-50 text-[#0F172A] text-xs font-black inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-sm"
                          >
                            <Phone size={12} className="text-[#0284C7]" />
                            <span className="tabular-nums">কল করুন</span>
                          </a>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="relative p-6 sm:p-7 bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0284C7] text-white overflow-hidden">
                      <svg
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.14]"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <defs>
                          <pattern id="academic-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                            <path
                              d="M 36 0 L 0 0 0 36"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="0.9"
                            />
                          </pattern>
                        </defs>
                        <rect width="100%" height="100%" fill="url(#academic-grid)" />
                      </svg>
                      <div className="relative z-10 space-y-4">
                        <div className="text-xs font-black text-sky-300 inline-flex items-center gap-1.5">
                          <ShieldCheck size={14} />
                          <span>{copy.campusTag}</span>
                        </div>
                        <div>
                          <h2 className="text-lg sm:text-xl font-black leading-snug">{institution.name}</h2>
                          {institution.address && (
                            <p className="text-xs text-slate-200/90 mt-1 flex items-start gap-1.5 leading-relaxed">
                              <MapPin size={13} className="shrink-0 mt-0.5 text-sky-300" />
                              <span>{institution.address}</span>
                            </p>
                          )}
                        </div>
                        {institution.phone && (
                          <div className="pt-1 flex flex-wrap items-center gap-2.5">
                            <a
                              href={`tel:${institution.phone}`}
                              className="h-9 px-4 rounded-xl bg-white hover:bg-sky-50 text-[#0F172A] text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition-colors"
                            >
                              <Phone size={13} className="text-[#0284C7]" />
                              <span className="tabular-nums">{institution.phone}</span>
                            </a>
                            {officeHours && (
                              <span className="text-[11px] font-bold text-slate-200 inline-flex items-center gap-1">
                                <Clock size={12} className="text-sky-300" />
                                <span>{officeHours}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {renderResultChecker('compact')}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TEMPLATE 4: ACADEMIC VIBRANT (Full-Width Indigo-Sky Gradient Hero + Amber Highlights + Overlapping Stats & Result Bar) */}
      {activeTheme === 'academic_vibrant' && (
        <section id="home" className="relative w-full scroll-mt-16 pb-10 sm:pb-12">
          <div className="relative w-full overflow-hidden bg-gradient-to-r from-[#312E81] via-[#2563EB] to-[#0EA5E9] text-white pt-12 pb-20 sm:pt-16 sm:pb-24">
            {heroImageUrl && (
              <>
                <img
                  src={heroImageUrl}
                  alt={institution.name}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-25"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#1E1B4B]/90 via-[#2563EB]/80 to-[#0284C7]/85" />
              </>
            )}

            {/* Clean Modern Geometric Diagonals SVG */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.1]"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <pattern id="vibrant-geo" width="64" height="64" patternUnits="userSpaceOnUse">
                  <path d="M0 64 L64 0" stroke="currentColor" strokeWidth="1" />
                  <circle cx="32" cy="32" r="2.2" fill="currentColor" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#vibrant-geo)" />
            </svg>

            <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 text-center space-y-5">
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs font-bold">
                <span className="px-3 py-1 rounded-lg bg-[#F59E0B] text-slate-950 font-black">
                  {isAdmissionOpen ? 'অনলাইন ভর্তি চলছে' : 'ভর্তি বর্তমানে বন্ধ'}
                </span>
                {establishedYear && (
                  <span className="text-sky-100 font-bold">স্থাপিত: {toBnDigit(establishedYear)}</span>
                )}
                {institution.address && (
                  <span className="inline-flex items-center gap-1 text-white/90">
                    <MapPin size={13} className="text-amber-300 shrink-0" />
                    <span>{institution.address}</span>
                  </span>
                )}
              </div>

              <h1
                className="text-3xl sm:text-4xl lg:text-5xl font-black leading-[1.16] tracking-tight text-white mx-auto max-w-3xl"
                style={{ textWrap: 'balance' }}
              >
                {institution.name}
              </h1>

              {englishName && (
                <p className="text-sm sm:text-base font-bold text-amber-200/95 tracking-wide mx-auto max-w-2xl -mt-1.5">
                  {englishName}
                </p>
              )}

              <p className="text-sm sm:text-base lg:text-lg text-sky-50/95 leading-relaxed max-w-2xl mx-auto font-medium">
                {ps.tagline || copy.defaultTagline}
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('admission')}
                  className="w-full sm:w-auto justify-center h-12 px-7 rounded-xl bg-[#F59E0B] hover:bg-amber-400 text-slate-950 font-black text-sm inline-flex items-center gap-2 shadow-lg shadow-indigo-950/25 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <UserPlus size={18} />
                  <span>{isAdmissionOpen ? 'অনলাইন ভর্তি আবেদন' : 'ভর্তি তথ্য দেখুন'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('notices')}
                  className="w-full sm:w-auto justify-center h-12 px-6 rounded-xl bg-white/15 hover:bg-white/25 border border-white/30 text-white font-black text-sm inline-flex items-center gap-2 backdrop-blur-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Bell size={17} className="text-amber-300" />
                  <span>সর্বশেষ নোটিশ</span>
                </button>
                {institution.phone && (
                  <a
                    href={`tel:${institution.phone}`}
                    className="w-full sm:w-auto justify-center h-12 px-5 rounded-xl bg-white text-[#312E81] hover:bg-indigo-50 font-black text-sm inline-flex items-center gap-2 shadow-sm transition-colors whitespace-nowrap"
                  >
                    <Phone size={15} className="text-[#2563EB]" />
                    <span className="tabular-nums">{institution.phone}</span>
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Overlapping Elevated Floating Quick-Stats + Instant Result Checker Bridge */}
          <div className="relative z-20 max-w-6xl mx-auto px-4 sm:px-6 -mt-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className={`lg:col-span-4 grid ${vibrantStatsGridClass} gap-2.5 sm:gap-3 bg-white rounded-3xl border border-indigo-200/80 shadow-xl shadow-indigo-950/10 p-3.5 sm:p-5`}>
                {showStudentCount && (
                  <div className="flex flex-col lg:flex-row items-center lg:justify-between p-2.5 sm:p-3 rounded-2xl bg-indigo-50/80 text-center lg:text-left">
                    <div>
                      <div className="text-lg sm:text-2xl font-black text-[#312E81] tabular-nums leading-none">
                        {toBnDigit(stats.student_count ?? 0)}+
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1">
                        মোট শিক্ষার্থী
                      </div>
                    </div>
                    <Users size={20} className="hidden lg:block text-[#4338CA]" />
                  </div>
                )}
                {showTeachers && (
                  <div className="flex flex-col lg:flex-row items-center lg:justify-between p-2.5 sm:p-3 rounded-2xl bg-sky-50/80 text-center lg:text-left">
                    <div>
                      <div className="text-lg sm:text-2xl font-black text-[#0284C7] tabular-nums leading-none">
                        {toBnDigit(stats.teacher_count ?? 0)}+
                      </div>
                      <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1">
                        অভিজ্ঞ শিক্ষক
                      </div>
                    </div>
                    <GraduationCap size={20} className="hidden lg:block text-[#0284C7]" />
                  </div>
                )}
                <div className="flex flex-col lg:flex-row items-center lg:justify-between p-2.5 sm:p-3 rounded-2xl bg-amber-50/80 text-center lg:text-left">
                  <div>
                    <div className="text-lg sm:text-2xl font-black text-[#D97706] tabular-nums leading-none">
                      {toBnDigit(classes.length)}
                    </div>
                    <div className="text-[11px] sm:text-xs font-bold text-slate-600 mt-1">
                      {copy.classesStatLabel}
                    </div>
                  </div>
                  <BookOpen size={20} className="hidden lg:block text-[#D97706]" />
                </div>
              </div>

              <div className="lg:col-span-8 flex flex-col justify-center">
                {renderResultChecker('wide')}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* SECTION 3 — WHY CHOOSE US (4 PILLARS) + ABOUT & PRINCIPAL'S MESSAGE   */}
      {/* ===================================================================== */}
      <section id="features" className="w-full bg-white border-b border-slate-200/70 py-14 sm:py-16 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-12 sm:space-y-14">
          {/* 4-Pillar Highlights */}
          <div>
            <div className="max-w-2xl mb-7 sm:mb-9">
              <h2 className={`text-2xl sm:text-3xl font-black tracking-tight ${tokens.headingColor}`}>
                আমাদের বৈশিষ্ট্যসমূহ
              </h2>
              <p className="text-sm sm:text-base text-slate-500 font-medium mt-1.5 leading-relaxed">
                সুশৃঙ্খল শিক্ষা পরিবেশ, আধুনিক ডিজিটাল ব্যবস্থাপনা এবং শিক্ষার্থীদের সার্বিক মানোন্নয়নে আমাদের অঙ্গীকার।
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              {copy.highlights.map((item, idx) => {
                const Icon = item.icon;
                const iconAccent = tokens.highlightIconClasses[idx % tokens.highlightIconClasses.length];
                return (
                  <div
                    key={item.title}
                    className={`p-5 sm:p-6 rounded-3xl border border-slate-200/80 hover:bg-white hover:shadow-md transition-all space-y-3.5 ${
                      activeTheme === 'madrasah_noor'
                        ? 'bg-[#FAFAF7] hover:border-emerald-200'
                        : activeTheme === 'academic_vibrant'
                          ? 'bg-indigo-50/30 hover:border-indigo-200'
                          : 'bg-[#F8FAFC] hover:border-blue-200'
                    }`}
                  >
                    <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center ${iconAccent}`}>
                      <Icon size={21} />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-base font-black text-slate-900">{item.title}</h3>
                      <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                        {item.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2-Column About Institution + Principal's Message (#about) */}
          <div id="about" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
            {/* Institution About Card */}
            <div
              className={`${
                principalMessage || principalName || principalPhotoUrl
                  ? 'lg:col-span-6'
                  : 'lg:col-span-12'
              } rounded-3xl border border-slate-200/80 p-6 sm:p-8 flex flex-col justify-between gap-5 ${
                activeTheme === 'madrasah_noor' ? 'bg-[#FAFAF7]' : 'bg-[#F8FAFC]'
              }`}
            >
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
                        tokens.highlightIconClasses[0]
                      }`}
                    >
                      <Building2 size={20} />
                    </div>
                    <div>
                      <h3 className={`text-lg sm:text-xl font-black ${tokens.headingColor}`}>
                        প্রতিষ্ঠান পরিচিতি
                      </h3>
                      {establishedYear && (
                        <p className={`text-xs font-bold ${tokens.secondaryAccentText}`}>
                          স্থাপিত: {toBnDigit(establishedYear)}
                        </p>
                      )}
                    </div>
                  </div>

                  {officeHours && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
                      <Clock size={13} className={tokens.accentText} />
                      <span>{officeHours}</span>
                    </span>
                  )}
                </div>

                <p className="text-sm sm:text-[15px] text-slate-600 font-medium leading-relaxed whitespace-pre-line">
                  {aboutText || copy.defaultAbout}
                </p>
              </div>
            </div>

            {/* Principal / Head Teacher / Director Message Card */}
            {(principalMessage || principalName || principalPhotoUrl) && (
              <div
                className={`lg:col-span-6 rounded-3xl border p-6 sm:p-8 flex flex-col justify-between gap-5 shadow-xs ${tokens.principalCardBg}`}
              >
                <div className="flex flex-col sm:flex-row items-start gap-4 sm:gap-5">
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 border-white shadow-md overflow-hidden bg-slate-100 flex items-center justify-center shrink-0">
                    {principalPhotoUrl ? (
                      <img
                        src={principalPhotoUrl}
                        alt={principalName || principalTitle}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User size={34} className={tokens.accentText} />
                    )}
                  </div>

                  <div className="space-y-2 flex-1 min-w-0">
                    <div className={`inline-flex items-center gap-1.5 text-xs font-black ${tokens.accentText}`}>
                      <Quote size={14} />
                      <span>{copy.principalHeading}</span>
                    </div>
                    <p className="text-sm text-slate-600 font-medium leading-relaxed whitespace-pre-line">
                      {principalMessage
                        ? `"${principalMessage}"`
                        : 'জ্ঞান, শৃঙ্খলা ও উত্তম চরিত্রের সমন্বয়ে একটি আদর্শ প্রজন্ম গড়ে তোলাই আমাদের মূল লক্ষ্য।'}
                    </p>
                  </div>
                </div>

                {(principalName || principalTitle) && (
                  <div className="pt-3 border-t border-slate-200/70 flex items-center justify-between gap-2">
                    <div>
                      {principalName && (
                        <div className={`text-sm sm:text-base font-black ${tokens.headingColor}`}>
                          {principalName}
                        </div>
                      )}
                      <div className={`text-xs font-bold ${tokens.secondaryAccentText}`}>
                        {principalTitle}
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-slate-400 truncate max-w-[180px]">
                      {institution.name}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 4 — CLASSES / BATCHES SHOWCASE + LATEST NOTICE BOARD          */}
      {/* ===================================================================== */}
      <section className={`w-full py-14 sm:py-16 border-b border-slate-200/70 ${tokens.sectionAltBg}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-12 sm:space-y-14">
          {/* Classes / Departments / Batches Showcase */}
          <div id="departments" className="scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7 sm:mb-9">
              <div className="max-w-2xl">
                <h2 className={`text-2xl sm:text-3xl font-black tracking-tight ${tokens.headingColor}`}>
                  {copy.classesHeading}
                </h2>
                <p className="text-sm sm:text-base text-slate-500 font-medium mt-1.5 leading-relaxed">
                  {copy.classesSubtitle}
                </p>
              </div>
              <div className="text-xs sm:text-sm font-bold text-slate-500 tabular-nums shrink-0">
                মোট {toBnDigit(classes.length)} {copy.classesCountSuffix}
              </div>
            </div>

            {classes.length === 0 ? (
              <div className="py-12 rounded-3xl border border-dashed border-slate-200 bg-white text-center space-y-2">
                <BookOpen size={28} className="mx-auto text-slate-300" />
                <p className="text-sm font-bold text-slate-500">তালিকা এখনো যুক্ত করা হয়নি।</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {classes.map((cls, idx) => {
                  const badgeLabel = copy.classBadges[idx % copy.classBadges.length];
                  const badgeColor = tokens.classBadgeClasses[idx % tokens.classBadgeClasses.length];
                  return (
                    <div
                      key={cls.id}
                      className={`p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/80 ${tokens.classHoverBorder} hover:shadow-md transition-all flex flex-col justify-between gap-4 group`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors ${tokens.classIconBg}`}
                          >
                            <BookOpen size={17} />
                          </div>
                          <span className={`text-[11px] font-black ${badgeColor}`}>
                            {badgeLabel}
                          </span>
                        </div>
                        <h3 className="text-sm sm:text-base font-black text-slate-800 leading-snug">
                          {cls.class_name}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAdmissionBranchId(institution.id);
                          setAdmissionClassId(cls.id);
                          setAdmissionAcademicYearId('');
                          setSubmittedApplication(null);
                          scrollToSection('admission');
                        }}
                        className={`w-full h-9 px-3 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${tokens.classBtn}`}
                      >
                        <span>ভর্তি আবেদন</span>
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Latest Notice Board (#notices) */}
          <div
            id="notices"
            className="scroll-mt-20 bg-white rounded-3xl border border-slate-200/80 shadow-sm p-5 sm:p-8"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
                    tokens.highlightIconClasses[0]
                  }`}
                >
                  <Megaphone size={20} />
                </div>
                <div>
                  <h2 className={`text-lg sm:text-xl font-black ${tokens.headingColor}`}>
                    সর্বশেষ নোটিশ বোর্ড
                  </h2>
                  <p className="text-xs text-slate-500 font-medium">
                    বিস্তারিত পড়তে যেকোনো নোটিশে ক্লিক করুন
                  </p>
                </div>
              </div>
              <span className="text-xs font-bold text-slate-400 tabular-nums shrink-0">
                মোট {toBnDigit(notices.length)} টি নোটিশ
              </span>
            </div>

            {notices.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <FileText size={30} className="mx-auto text-slate-300" />
                <p className="text-sm font-bold text-slate-500">এখনো কোনো পাবলিক নোটিশ প্রকাশিত হয়নি।</p>
                <p className="text-xs text-slate-400">নতুন ঘোষণা প্রকাশ হলে এখানে দেখতে পাবেন।</p>
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {notices.slice(0, 6).map((notice) => (
                  <button
                    key={notice.id}
                    type="button"
                    onClick={() => setActiveNotice(notice)}
                    className="w-full text-left p-4 rounded-2xl border border-slate-200/70 bg-slate-50/70 hover:bg-white hover:border-slate-300 hover:shadow-xs transition-all group cursor-pointer flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm sm:text-[15px] font-black text-slate-800 line-clamp-1">
                          {notice.title}
                        </h3>
                        <ChevronRight
                          size={16}
                          className="text-slate-300 group-hover:text-slate-600 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5"
                        />
                      </div>
                      <p className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                        {notice.message}
                      </p>
                    </div>
                    <div className={`flex items-center gap-1.5 text-[11px] font-bold tabular-nums pt-1 ${tokens.secondaryAccentText}`}>
                      <Clock size={12} />
                      <span>{formatBnDate(notice.created_at)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 5 — TEACHERS + CAMPUS PHOTO GALLERY                           */}
      {/* ===================================================================== */}
      <section className="w-full bg-white border-b border-slate-200/70 py-14 sm:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-12 sm:space-y-14">
          {/* Teachers Row (#teachers) */}
          {showTeachers && visibleTeachers.length > 0 && (
            <div id="teachers" className="scroll-mt-20">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
                <div>
                  <h2 className={`text-2xl sm:text-3xl font-black tracking-tight ${tokens.headingColor}`}>
                    {copy.teachersHeading}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-500 font-medium mt-1.5">
                    {copy.teachersSubtitle}
                  </p>
                </div>
                {stats.teacher_count !== null && stats.teacher_count !== undefined && (
                  <span className="text-xs sm:text-sm font-bold text-slate-500 tabular-nums shrink-0">
                    মোট {toBnDigit(stats.teacher_count)} জন শিক্ষক
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 sm:gap-5">
                {visibleTeachers.map((teacher) => {
                  const assignedClasses = Array.isArray(teacher.assigned_classes)
                    ? teacher.assigned_classes.filter(Boolean)
                    : [];
                  const qualification = (teacher.qualification || '').trim();
                  return (
                    <div
                      key={teacher.id}
                      className={`p-4 sm:p-5 rounded-3xl border border-slate-200/80 hover:bg-white hover:shadow-md transition-all text-center flex flex-col justify-between gap-3 ${
                        activeTheme === 'madrasah_noor' ? 'bg-[#FAFAF7]' : 'bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full mx-auto overflow-hidden border-2 border-white shadow-sm bg-slate-100 flex items-center justify-center">
                          {teacher.photo_url && isSafeImageSrc(teacher.photo_url) ? (
                            <img
                              src={teacher.photo_url}
                              alt={teacher.teacher_name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <User size={26} className={tokens.accentText} />
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <h3 className="text-sm sm:text-base font-black text-slate-900 line-clamp-1">
                            {teacher.teacher_name}
                          </h3>
                          <p className={`text-xs font-bold line-clamp-1 ${tokens.secondaryAccentText}`}>
                            {teacher.designation || copy.teacherFallbackRole}
                          </p>
                          {qualification && (
                            <p className="text-[11px] font-semibold text-slate-500 flex items-center justify-center gap-1 leading-snug pt-0.5">
                              <GraduationCap size={12} className="shrink-0 text-slate-400" />
                              <span className="line-clamp-2">{qualification}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      {assignedClasses.length > 0 && (
                        <div className="pt-2.5 border-t border-slate-200/70">
                          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide flex items-center justify-center gap-1 mb-1">
                            <BookOpen size={11} className="shrink-0" />
                            <span>দায়িত্বপ্রাপ্ত {copy.resultClassLabel}</span>
                          </div>
                          <p className="text-[11px] font-bold text-slate-700 leading-relaxed line-clamp-2">
                            {assignedClasses.join(' · ')}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Campus Photo Gallery (#gallery) */}
          <div id="gallery" className="scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
              <div>
                <h2 className={`text-2xl sm:text-3xl font-black tracking-tight ${tokens.headingColor}`}>
                  ক্যাম্পাস ফটো গ্যালারি
                </h2>
                <p className="text-sm sm:text-base text-slate-500 font-medium mt-1.5">
                  {copy.gallerySubtitle}
                </p>
              </div>
              {galleryUrls.length > 0 && (
                <span className="text-xs font-bold text-slate-400">
                  বড় করে দেখতে যেকোনো ছবিতে ট্যাপ করুন
                </span>
              )}
            </div>

            {galleryUrls.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
                {galleryUrls.map((imgUrl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setLightboxImage(imgUrl)}
                    className="group relative aspect-[4/3] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 shadow-xs hover:shadow-lg transition-all cursor-pointer"
                  >
                    <img
                      src={imgUrl}
                      alt={`${institution.name} ক্যাম্পাস ${toBnDigit(idx + 1)}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-slate-950/0 group-hover:bg-slate-950/25 transition-colors flex items-center justify-center">
                      <span className="opacity-0 group-hover:opacity-100 transition-opacity w-9 h-9 rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow-sm">
                        <ImageIcon size={17} />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                {copy.fallbackCampusCards.map((card, idx) => {
                  const Icon = card.icon;
                  const grad = tokens.fallbackGradients[idx % tokens.fallbackGradients.length];
                  return (
                    <div
                      key={card.title}
                      className={`p-5 rounded-2xl bg-gradient-to-br ${grad} text-white flex flex-col justify-between gap-4 min-h-[140px] shadow-sm`}
                    >
                      <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center">
                        <Icon size={18} />
                      </div>
                      <div>
                        <h3 className="text-sm font-black leading-snug">{card.title}</h3>
                        <p className="text-[11px] text-white/85 font-medium mt-1 leading-relaxed">
                          {card.subtitle}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 6 — ONLINE ADMISSION PORTAL CARD (#admission)                 */}
      {/* ===================================================================== */}
      <section id="admission" className={`w-full py-14 sm:py-16 scroll-mt-16 ${tokens.sectionAltBg}`}>
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-6">
          {/* Gradient Banner Header */}
          <div
            className={`rounded-3xl bg-gradient-to-r ${tokens.admissionBanner} text-white p-6 sm:p-8 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
          >
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-black text-amber-200">
                <UserPlus size={14} />
                <span>{isAdmissionOpen ? 'অনলাইন ভর্তি আবেদন ফরম' : 'ভর্তি সংক্রান্ত তথ্য'}</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight">অনলাইন ভর্তি পোর্টাল</h2>
              <p className="text-xs sm:text-sm text-white/85 font-medium leading-relaxed">
                সঠিক তথ্য দিয়ে নিচের ফরমটি পূরণ করুন। অফিস থেকে যাচাই করে আপনার সাথে যোগাযোগ করা হবে।
              </p>
            </div>
            {institution.phone && (
              <a
                href={`tel:${institution.phone}`}
                className="h-11 px-5 rounded-xl bg-white hover:bg-slate-50 text-slate-900 text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 shrink-0 shadow-sm transition-colors"
              >
                <Phone size={15} className={tokens.secondaryAccentText} />
                <span className="tabular-nums">{institution.phone}</span>
              </a>
            )}
          </div>

          {/* Form Body / Closed Gate */}
          <div className="bg-white rounded-[2rem] shadow-xl shadow-slate-900/5 border border-slate-200/80 p-5 sm:p-8 lg:p-10 space-y-6">
            {hasMultipleBranches && !submittedApplication && (
              <div className="space-y-3 pb-5 border-b border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className={`text-sm font-black flex items-center gap-2 ${tokens.headingColor}`}>
                    <Building2 size={17} className={tokens.accentText} />
                    <span>
                      ভর্তিচ্ছু শাখা / ক্যাম্পাস নির্বাচন করুন <span className="text-rose-600">*</span>
                    </span>
                  </label>
                  <span className="text-[11px] font-bold text-slate-500">
                    {toBnDigit(allBranches.length)}টি ক্যাম্পাস চালু রয়েছে
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {allBranches.map((branch) => {
                    const isSelected = branch.id === admissionTargetInstitutionId;
                    const branchClosed = branch.admission_open === false;
                    return (
                      <button
                        key={branch.id}
                        type="button"
                        onClick={() => handleSelectAdmissionBranch(branch.id)}
                        className={`text-left p-3.5 sm:p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-start justify-between gap-3 ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50/60 shadow-sm'
                            : 'border-slate-200/90 bg-slate-50/70 hover:border-slate-300 hover:bg-white'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] font-black px-2 py-0.5 rounded-md ${
                                branch.is_main
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {branch.is_main ? 'মূল ক্যাম্পাস' : 'শাখা'}
                            </span>
                            {branchClosed && (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                                ভর্তি বন্ধ
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-black text-slate-900 leading-snug">
                            {branch.name}
                          </div>
                          {branch.address && (
                            <div className="text-[11px] font-medium text-slate-500 flex items-start gap-1 leading-snug">
                              <MapPin size={12} className="shrink-0 mt-0.5 text-slate-400" />
                              <span className="line-clamp-1">{branch.address}</span>
                            </div>
                          )}
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                            isSelected
                              ? 'bg-blue-600 text-white'
                              : 'border-2 border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <CheckCircle2 size={14} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {!isSelectedBranchAdmissionOpen ? (
              <div className="rounded-3xl bg-amber-50/70 border border-amber-200/80 p-6 sm:p-8 text-center space-y-5">
                <div className="w-16 h-16 rounded-2xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center mx-auto">
                  <Lock size={28} />
                </div>
                <div className="space-y-2 max-w-md mx-auto">
                  <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                    {hasMultipleBranches && activeAdmissionBranch
                      ? `${activeAdmissionBranch.name}-এ বর্তমানে অনলাইন ভর্তি বন্ধ রয়েছে`
                      : 'বর্তমানে অনলাইন ভর্তি কার্যক্রম বন্ধ রয়েছে'}
                  </h3>
                  <p className="text-sm text-slate-600 font-medium leading-relaxed">
                    {hasMultipleBranches
                      ? 'উপর থেকে অন্য একটি চালু শাখা নির্বাচন করুন অথবা সরাসরি ভর্তি তথ্যের জন্য অফিসে যোগাযোগ করুন।'
                      : 'পরবর্তী ভর্তি বিজ্ঞপ্তি অথবা সরাসরি ভর্তি সংক্রান্ত তথ্যের জন্য প্রতিষ্ঠানের অফিসে যোগাযোগ করুন।'}
                  </p>
                </div>

                {admissionNote && (
                  <div className="max-w-md mx-auto px-4 py-3 rounded-2xl bg-white border border-amber-200 text-xs sm:text-sm font-bold text-amber-900 leading-relaxed">
                    {admissionNote}
                  </div>
                )}

                {(activeAdmissionBranch?.phone || institution.phone) && (
                  <div className="pt-1">
                    <a
                      href={`tel:${activeAdmissionBranch?.phone || institution.phone}`}
                      className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-black shadow-sm transition-colors ${tokens.headerCta}`}
                    >
                      <Phone size={16} />
                      <span>কল করুন:</span>
                      <span className="tabular-nums">
                        {activeAdmissionBranch?.phone || institution.phone}
                      </span>
                    </a>
                  </div>
                )}
              </div>
            ) : submittedApplication ? (
              <div className="rounded-3xl bg-emerald-50/70 border border-emerald-200 p-6 sm:p-8 text-center space-y-5 animate-in fade-in duration-300">
                <div className="w-16 h-16 rounded-2xl bg-[#059669] text-white flex items-center justify-center mx-auto shadow-md shadow-emerald-600/20">
                  <CheckCircle2 size={32} />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl sm:text-2xl font-black text-emerald-950">
                    আপনার ভর্তি আবেদন সফলভাবে জমা হয়েছে!
                  </h3>
                  <p className="text-sm text-emerald-800 font-medium">
                    শিক্ষার্থী: <span className="font-black">{submittedApplication.studentName}</span>
                    {submittedApplication.branchName
                      ? ` · শাখা: ${submittedApplication.branchName}`
                      : ''}
                    {submittedApplication.academicYearName
                      ? ` · শিক্ষাবর্ষ: ${submittedApplication.academicYearName}`
                      : ''}
                    {submittedApplication.className ? ` · ${copy.resultClassLabel}: ${submittedApplication.className}` : ''}
                  </p>
                </div>

                {submittedApplication.applicationId && (
                  <div className="inline-block px-5 py-3 rounded-2xl bg-white border border-emerald-200">
                    <div className="text-[11px] font-bold text-slate-500">আবেদন আইডি (Application ID)</div>
                    <div className={`text-base sm:text-lg font-black font-mono tabular-nums mt-0.5 ${tokens.headingColor}`}>
                      {submittedApplication.applicationId.slice(0, 8).toUpperCase()}
                    </div>
                  </div>
                )}

                {(submittedApplication.branchPhone || institution.phone) && (
                  <div className="pt-1">
                    <p className="text-xs font-bold text-slate-600 mb-2">
                      জরুরি প্রয়োজনে প্রতিষ্ঠানের সাথে যোগাযোগ করুন:
                    </p>
                    <a
                      href={`tel:${submittedApplication.branchPhone || institution.phone}`}
                      className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-black transition-colors ${tokens.headerCta}`}
                    >
                      <Phone size={16} />
                      <span className="tabular-nums">
                        {submittedApplication.branchPhone || institution.phone}
                      </span>
                    </a>
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={resetAdmissionForm}
                    className={`text-xs sm:text-sm font-black hover:underline cursor-pointer ${tokens.accentText}`}
                  >
                    আরেকজন শিক্ষার্থীর আবেদন করুন
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitAdmission} className="space-y-7">
                {admissionNote && (
                  <div className="p-3.5 sm:p-4 rounded-2xl bg-blue-50/90 border border-blue-200/80 text-slate-800 text-xs sm:text-sm font-bold flex items-start gap-2.5 leading-relaxed">
                    <Info size={18} className={`${tokens.accentText} shrink-0 mt-0.5`} />
                    <span>{admissionNote}</span>
                  </div>
                )}

                {submitError && (
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-bold flex items-center gap-2">
                    <AlertCircle size={17} className="shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* Group 1 — ছবি আপলোড */}
                <div className="space-y-3">
                  <h3 className={`text-sm font-black pb-2 border-b border-slate-100 ${tokens.headingColor}`}>
                    ১. শিক্ষার্থীর ছবি (ঐচ্ছিক)
                  </h3>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/70">
                    <div className="w-20 h-20 rounded-2xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                      {photoDataUrl && isSafeImageSrc(photoDataUrl) ? (
                        <img
                          src={photoDataUrl}
                          alt="শিক্ষার্থীর ছবি"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Camera size={24} className="text-slate-400" />
                      )}
                    </div>
                    <div className="space-y-2 flex-1 min-w-0">
                      <p className="text-xs sm:text-sm text-slate-600 font-medium">
                        পাসপোর্ট সাইজের পরিষ্কার ছবি দিন। আপলোডের আগে স্বয়ংক্রিয়ভাবে কমপ্রেস (৭০ KB-এর নিচে) করা হবে।
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={photoInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handlePhotoChange}
                          className="hidden"
                          id="public-admission-photo"
                        />
                        <label
                          htmlFor="public-admission-photo"
                          className="h-9 px-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-xs font-black text-slate-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          {photoCompressing ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Camera size={14} />
                          )}
                          <span>{photoDataUrl ? 'ছবি পরিবর্তন করুন' : 'ছবি নির্বাচন করুন'}</span>
                        </label>
                        {photoDataUrl && (
                          <>
                            <span className="text-[11px] font-bold text-[#059669] tabular-nums">
                              প্রস্তুত ({toBnDigit(photoSizeKB)} KB)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setPhotoDataUrl('');
                                setPhotoSizeKB(0);
                              }}
                              className="h-9 px-2.5 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 size={14} />
                              <span>মুছুন</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Group 2 — শিক্ষার্থীর তথ্য */}
                <div className="space-y-4">
                  <h3 className={`text-sm font-black pb-2 border-b border-slate-100 ${tokens.headingColor}`}>
                    ২. শিক্ষার্থীর তথ্য
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        শিক্ষার্থীর নাম <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        placeholder="বাংলায় পূর্ণ নাম লিখুন"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        ইংরেজি নাম
                      </label>
                      <input
                        type="text"
                        value={studentNameEn}
                        onChange={(e) => setStudentNameEn(e.target.value)}
                        placeholder="Full Name in English"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>

                    {admissionAcademicYears.length > 0 && (
                      <div className="sm:col-span-2">
                        <label className="text-xs font-bold text-slate-700 block mb-1.5">
                          ভর্তিচ্ছু শিক্ষাবর্ষ / সেশন <span className="text-rose-600">*</span>
                        </label>
                        <select
                          required
                          value={admissionAcademicYearId}
                          onChange={(e) => setAdmissionAcademicYearId(e.target.value)}
                          className={`w-full h-11 px-3.5 rounded-xl border text-sm font-bold outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all ${
                            !admissionAcademicYearId
                              ? 'border-amber-300 bg-amber-50/50 text-slate-700'
                              : 'border-slate-200 bg-slate-50 text-slate-900'
                          }`}
                        >
                          <option value="">-- শিক্ষাবর্ষ (সেশন) নির্বাচন করুন --</option>
                          {admissionAcademicYears.map((yr) => (
                            <option key={yr.id} value={yr.id}>
                              {yr.is_advance || yr.status !== 'active'
                                ? `${yr.year_name} — (অগ্রিম / আগামী সেশন)`
                                : `${yr.year_name} (চলমান শিক্ষাবর্ষ)`}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-[11px] font-medium text-slate-500">
                          অনুগ্রহ করে আপনি কোন শিক্ষাবর্ষে ভর্তি হতে চান তা নিশ্চিত হয়ে নির্বাচন করুন।
                        </p>
                      </div>
                    )}

                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        {copy.admissionClassLabel} <span className="text-rose-600">*</span>
                      </label>
                      <select
                        required
                        value={admissionClassId}
                        onChange={(e) => setAdmissionClassId(e.target.value)}
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      >
                        <option value="">
                          {admissionClasses.length > 0
                            ? copy.admissionClassPlaceholder
                            : 'এই শাখায় এখনো কোনো শ্রেণি যুক্ত নেই'}
                        </option>
                        {admissionClasses.map((cls) => (
                          <option key={cls.id} value={cls.id}>
                            {cls.class_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        জন্ম তারিখ
                      </label>
                      <input
                        type="date"
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white tabular-nums transition-all`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">লিঙ্গ</label>
                      <div className="grid grid-cols-2 gap-2.5 max-w-xs">
                        <button
                          type="button"
                          onClick={() => setGender('male')}
                          className={`h-10 rounded-xl border text-xs sm:text-sm font-black transition-all cursor-pointer ${
                            gender === 'male'
                              ? `${tokens.headerCta} border-transparent`
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          ছাত্র (পুরুষ)
                        </button>
                        <button
                          type="button"
                          onClick={() => setGender('female')}
                          className={`h-10 rounded-xl border text-xs sm:text-sm font-black transition-all cursor-pointer ${
                            gender === 'female'
                              ? `${tokens.headerCta} border-transparent`
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          ছাত্রী (মহিলা)
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Group 3 — অভিভাবক ও ঠিকানা */}
                <div className="space-y-4">
                  <h3 className={`text-sm font-black pb-2 border-b border-slate-100 ${tokens.headingColor}`}>
                    ৩. অভিভাবক ও ঠিকানা
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        পিতার নাম
                      </label>
                      <input
                        type="text"
                        value={fatherName}
                        onChange={(e) => setFatherName(e.target.value)}
                        placeholder="পিতার পূর্ণ নাম"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        মাতার নাম
                      </label>
                      <input
                        type="text"
                        value={motherName}
                        onChange={(e) => setMotherName(e.target.value)}
                        placeholder="মাতার পূর্ণ নাম"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        অভিভাবকের মোবাইল নম্বর <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="tel"
                        required
                        inputMode="tel"
                        value={guardianPhone}
                        onChange={(e) => setGuardianPhone(e.target.value)}
                        placeholder="01XXXXXXXXX"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white tabular-nums transition-all`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        বর্তমান ঠিকানা
                      </label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="গ্রাম/মহল্লা, ডাকঘর, উপজেলা, জেলা"
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">
                        পূর্ববর্তী প্রতিষ্ঠান (যদি থাকে)
                      </label>
                      <input
                        type="text"
                        value={previousInstitution}
                        onChange={(e) => setPreviousInstitution(e.target.value)}
                        placeholder={copy.previousInstPlaceholder}
                        className={`w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${tokens.focusRing} focus:bg-white transition-all`}
                      />
                    </div>
                  </div>
                </div>

                {/* Security Captcha & Submit */}
                <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-2xl px-4 py-2.5">
                    <span className="text-xs font-bold text-slate-600 whitespace-nowrap">
                      নিরাপত্তা যাচাই:
                    </span>
                    <span className={`text-sm font-black tabular-nums whitespace-nowrap ${tokens.headingColor}`}>
                      {toBnDigit(captcha.a)} + {toBnDigit(captcha.b)} =
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={captchaAnswer}
                      onChange={(e) => setCaptchaAnswer(e.target.value)}
                      placeholder="?"
                      aria-label="যোগফল লিখুন"
                      className={`w-16 h-9 px-2.5 rounded-xl border border-slate-300 bg-white text-center text-sm font-black text-slate-900 tabular-nums outline-none focus:ring-2 ${tokens.focusRing}`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCaptcha(generateCaptcha());
                        setCaptchaAnswer('');
                      }}
                      title="নতুন প্রশ্ন"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white transition-colors cursor-pointer"
                    >
                      <RefreshCw size={15} />
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || photoCompressing}
                    className={`h-12 px-7 rounded-xl bg-gradient-to-r ${tokens.admissionSubmitBtn} text-white text-sm font-black inline-flex items-center justify-center gap-2 shadow-lg active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap`}
                  >
                    {submitting ? (
                      <>
                        <Loader2 size={18} className="animate-spin" />
                        <span>জমা হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <UserPlus size={18} />
                        <span>আবেদন জমা দিন</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 6B — OPTIONAL ONLINE PAYMENT / DONATION (#payment)            */}
      {/* ===================================================================== */}
      {hasOnlinePayment && onlinePaymentConfig && (
        <section
          id="payment"
          className="w-full bg-white border-t border-slate-200/80 py-14 sm:py-16 scroll-mt-16"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-6 sm:space-y-8">
            {/* Section Header */}
            <div className="text-center max-w-2xl mx-auto space-y-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-xs font-black">
                <Wallet size={14} />
                <span>অনলাইন পেমেন্ট</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                {(onlinePaymentConfig.title || '').trim() || 'অনলাইন পেমেন্ট / দান ও অনুদান'}
              </h2>
              {(onlinePaymentConfig.instruction || '').trim() ? (
                <p className="text-xs sm:text-sm font-medium text-slate-600 leading-relaxed">
                  {onlinePaymentConfig.instruction}
                </p>
              ) : (
                <p className="text-xs sm:text-sm font-medium text-slate-500 leading-relaxed">
                  নিচের যেকোনো মাধ্যমে ট্যাপ করে নাম্বার কপি করুন এবং সরাসরি পেমেন্ট অ্যাপ থেকে টাকা পাঠান।
                </p>
              )}
            </div>

            {/* Inline Copy/App Toast Banner */}
            {paymentToast && (
              <div
                role="status"
                aria-live="polite"
                className="max-w-2xl mx-auto px-4 py-3 rounded-2xl bg-emerald-600 text-white shadow-lg flex items-center justify-between gap-3 text-xs sm:text-sm font-bold"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={18} className="shrink-0" />
                  <span className="break-words">{paymentToast}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentToast(null)}
                  aria-label="বন্ধ করুন"
                  className="p-1 rounded-lg hover:bg-white/15 shrink-0 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* Mobile Banking Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* bKash Card */}
              {(onlinePaymentConfig.bkash_number || '').trim() && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenPaymentApp('bKash', onlinePaymentConfig.bkash_number || '')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenPaymentApp('bKash', onlinePaymentConfig.bkash_number || '');
                    }
                  }}
                  className="group relative rounded-2xl border border-[#E2136E]/25 bg-gradient-to-br from-white via-rose-50/40 to-pink-50/70 p-4 sm:p-5 shadow-xs hover:shadow-md hover:border-[#E2136E]/50 transition-all cursor-pointer flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#E2136E] text-white flex items-center justify-center font-black text-xs shadow-sm shrink-0">
                          bKash
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-black text-slate-900">বিকাশ (bKash)</div>
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md bg-[#E2136E]/10 text-[#E2136E] text-[10px] font-black uppercase">
                            {formatPaymentTypeLabel(onlinePaymentConfig.bkash_type)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-3.5 py-2.5 rounded-xl bg-white border border-[#E2136E]/20 flex items-center justify-between gap-2">
                      <span className="text-base sm:text-lg font-black tracking-wider text-slate-900 tabular-nums break-all">
                        {(onlinePaymentConfig.bkash_number || '').trim()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyPaymentValue('bKash', onlinePaymentConfig.bkash_number || '', 'বিকাশ নাম্বার');
                      }}
                      className="col-span-2 h-10 px-2.5 rounded-xl border border-[#E2136E]/30 bg-white hover:bg-rose-50 text-[#E2136E] text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedPaymentKey === 'bKash' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedPaymentKey === 'bKash' ? 'কপি হয়েছে' : 'কপি করুন'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenPaymentApp('bKash', onlinePaymentConfig.bkash_number || '');
                      }}
                      className="col-span-3 h-10 px-3 rounded-xl bg-[#E2136E] hover:bg-[#C10E5D] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink size={14} />
                      <span>বিকাশ অ্যাপ খুলুন</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Nagad Card */}
              {(onlinePaymentConfig.nagad_number || '').trim() && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenPaymentApp('Nagad', onlinePaymentConfig.nagad_number || '')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenPaymentApp('Nagad', onlinePaymentConfig.nagad_number || '');
                    }
                  }}
                  className="group relative rounded-2xl border border-[#F6921E]/35 bg-gradient-to-br from-white via-orange-50/40 to-amber-50/70 p-4 sm:p-5 shadow-xs hover:shadow-md hover:border-[#F6921E]/70 transition-all cursor-pointer flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#F6921E] text-white flex items-center justify-center font-black text-xs shadow-sm shrink-0">
                          Nagad
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-black text-slate-900">নগদ (Nagad)</div>
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md bg-[#F6921E]/15 text-[#C2410C] text-[10px] font-black uppercase">
                            {formatPaymentTypeLabel(onlinePaymentConfig.nagad_type)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-3.5 py-2.5 rounded-xl bg-white border border-[#F6921E]/25 flex items-center justify-between gap-2">
                      <span className="text-base sm:text-lg font-black tracking-wider text-slate-900 tabular-nums break-all">
                        {(onlinePaymentConfig.nagad_number || '').trim()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyPaymentValue('Nagad', onlinePaymentConfig.nagad_number || '', 'নগদ নাম্বার');
                      }}
                      className="col-span-2 h-10 px-2.5 rounded-xl border border-[#F6921E]/40 bg-white hover:bg-amber-50 text-[#C2410C] text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedPaymentKey === 'Nagad' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedPaymentKey === 'Nagad' ? 'কপি হয়েছে' : 'কপি করুন'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenPaymentApp('Nagad', onlinePaymentConfig.nagad_number || '');
                      }}
                      className="col-span-3 h-10 px-3 rounded-xl bg-[#F6921E] hover:bg-[#DC7D10] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink size={14} />
                      <span>নগদ অ্যাপ খুলুন</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Rocket Card */}
              {(onlinePaymentConfig.rocket_number || '').trim() && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenPaymentApp('Rocket', onlinePaymentConfig.rocket_number || '')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenPaymentApp('Rocket', onlinePaymentConfig.rocket_number || '');
                    }
                  }}
                  className="group relative rounded-2xl border border-[#8C3494]/25 bg-gradient-to-br from-white via-purple-50/40 to-fuchsia-50/60 p-4 sm:p-5 shadow-xs hover:shadow-md hover:border-[#8C3494]/50 transition-all cursor-pointer flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#8C3494] text-white flex items-center justify-center font-black text-[11px] shadow-sm shrink-0">
                          Rocket
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-black text-slate-900">রকেট (Rocket)</div>
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md bg-[#8C3494]/10 text-[#8C3494] text-[10px] font-black uppercase">
                            {formatPaymentTypeLabel(onlinePaymentConfig.rocket_type)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-3.5 py-2.5 rounded-xl bg-white border border-[#8C3494]/20 flex items-center justify-between gap-2">
                      <span className="text-base sm:text-lg font-black tracking-wider text-slate-900 tabular-nums break-all">
                        {(onlinePaymentConfig.rocket_number || '').trim()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyPaymentValue('Rocket', onlinePaymentConfig.rocket_number || '', 'রকেট নাম্বার');
                      }}
                      className="col-span-2 h-10 px-2.5 rounded-xl border border-[#8C3494]/30 bg-white hover:bg-purple-50 text-[#8C3494] text-xs font-black inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedPaymentKey === 'Rocket' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedPaymentKey === 'Rocket' ? 'কপি হয়েছে' : 'কপি করুন'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenPaymentApp('Rocket', onlinePaymentConfig.rocket_number || '');
                      }}
                      className="col-span-3 h-10 px-3 rounded-xl bg-[#8C3494] hover:bg-[#712778] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink size={14} />
                      <span>রকেট অ্যাপ খুলুন</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bank Account Card (if configured) */}
            {(onlinePaymentConfig.bank_details || '').trim() && (
              <div className="rounded-2xl border border-blue-200/80 bg-gradient-to-br from-slate-50 to-blue-50/50 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Landmark size={18} />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-black text-slate-900">ব্যাংক একাউন্ট তথ্য (Bank Transfer)</div>
                    <p className="text-xs sm:text-sm font-medium text-slate-700 whitespace-pre-line break-words leading-relaxed">
                      {(onlinePaymentConfig.bank_details || '').trim()}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyPaymentValue('Bank', onlinePaymentConfig.bank_details || '', 'ব্যাংক একাউন্ট তথ্য')
                  }
                  className="h-10 px-4 rounded-xl bg-white hover:bg-blue-50 border border-blue-200 text-[#2563EB] text-xs font-black inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {copiedPaymentKey === 'Bank' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedPaymentKey === 'Bank' ? 'কপি হয়েছে' : 'তথ্য কপি করুন'}</span>
                </button>
              </div>
            )}

            {/* Optional TrxID Payment Confirmation Form (ONLY when enable_trx_form === true) */}
            {onlinePaymentConfig.enable_trx_form === true && (
              <div className="rounded-2xl sm:rounded-3xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setShowTrxForm((prev) => !prev);
                    setPaymentSubmitError(null);
                  }}
                  className="w-full px-4 sm:px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 text-[#2563EB] flex items-center justify-center shrink-0">
                      <Send size={16} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm sm:text-base font-black text-slate-900">
                        পেমেন্ট কনফার্মেশন জমা দিন
                      </div>
                      <p className="text-[11px] sm:text-xs font-medium text-slate-500">
                        টাকা পাঠানোর পর ট্রানজেকশন আইডি (TrxID) ও তথ্য জানিয়ে দিন
                      </p>
                    </div>
                  </div>
                  <span className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-600 flex items-center justify-center shrink-0">
                    {showTrxForm ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </span>
                </button>

                {showTrxForm && (
                  <div className="px-4 sm:px-6 pb-5 pt-2 border-t border-slate-200/80 bg-white">
                    {paymentSubmitSuccess ? (
                      <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
                        <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mx-auto shadow-sm">
                          <CheckCircle2 size={24} />
                        </div>
                        <div className="space-y-1">
                          <h4 className="text-base font-black text-emerald-900">ধন্যবাদ!</h4>
                          <p className="text-xs sm:text-sm font-bold text-emerald-800">
                            {paymentSubmitSuccess}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPaymentSubmitSuccess(null)}
                          className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                        >
                          আরেকটি পেমেন্ট তথ্য জমা দিন
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={handleSubmitPaymentNotice} className="space-y-3.5 pt-2">
                        {paymentSubmitError && (
                          <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                            <AlertCircle size={15} className="shrink-0" />
                            <span>{paymentSubmitError}</span>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              আপনার নাম <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              maxLength={120}
                              value={payPayerName}
                              onChange={(e) => setPayPayerName(e.target.value)}
                              placeholder="যেমন: মোঃ আব্দুল্লাহ"
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              মোবাইল নাম্বার <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="tel"
                              required
                              maxLength={25}
                              value={payPayerPhone}
                              onChange={(e) => setPayPayerPhone(e.target.value)}
                              placeholder="01XXXXXXXXX"
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              পেমেন্ট মাধ্যম <span className="text-rose-500">*</span>
                            </label>
                            <select
                              required
                              value={payMethod}
                              onChange={(e) => setPayMethod(e.target.value as any)}
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            >
                              {configuredPaymentMethods.map((m) => (
                                <option key={m} value={m}>
                                  {m === 'bKash'
                                    ? 'বিকাশ (bKash)'
                                    : m === 'Nagad'
                                      ? 'নগদ (Nagad)'
                                      : m === 'Rocket'
                                        ? 'রকেট (Rocket)'
                                        : 'ব্যাংক (Bank)'}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              টাকার পরিমাণ (৳) <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="number"
                              required
                              min={1}
                              step="any"
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              placeholder="যেমন: 1000"
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              উদ্দেশ্য
                            </label>
                            <select
                              value={payPurpose}
                              onChange={(e) => setPayPurpose(e.target.value)}
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            >
                              <option value="মাসিক বেতন">মাসিক বেতন</option>
                              <option value="ভর্তি ফি">ভর্তি ফি</option>
                              <option value="দান ও অনুদান">দান ও অনুদান</option>
                              <option value="অন্যান্য">অন্যান্য</option>
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="text-xs font-black text-slate-700 block">
                              ট্রানজেকশন আইডি (TrxID)
                            </label>
                            <input
                              type="text"
                              maxLength={80}
                              value={payTrxId}
                              onChange={(e) => setPayTrxId(e.target.value)}
                              placeholder="যেমন: BGH7X92KLP"
                              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-bold text-slate-900 outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-black text-slate-700 block">
                            ঐচ্ছিক নোট (ছাত্রের নাম / শ্রেণি / রোল)
                          </label>
                          <input
                            type="text"
                            maxLength={300}
                            value={payStudentNote}
                            onChange={(e) => setPayStudentNote(e.target.value)}
                            placeholder="যেমন: ছাত্রের নাম: রাফি, শ্রেণি: ৫ম, রোল: ১২"
                            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2563EB] text-sm font-medium text-slate-900 outline-none"
                          />
                        </div>

                        <div className="pt-1 flex justify-end">
                          <button
                            type="submit"
                            disabled={submittingPayment}
                            className="w-full sm:w-auto h-11 px-6 rounded-xl bg-[#2563EB] hover:bg-[#1E3A8A] text-white text-sm font-black inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer"
                          >
                            {submittingPayment ? (
                              <>
                                <Loader2 size={16} className="animate-spin" />
                                <span>জমা হচ্ছে...</span>
                              </>
                            ) : (
                              <>
                                <Send size={15} />
                                <span>পেমেন্ট তথ্য জমা দিন</span>
                              </>
                            )}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* SECTION 7 — COMPACT 2-COLUMN INSTITUTIONAL FOOTER (#contact)          */}
      {/* ===================================================================== */}
      <footer id="contact" className={`w-full text-slate-300 scroll-mt-16 ${tokens.footerBg}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start">
            {/* Left Zone */}
            <div className="lg:col-span-6 text-center lg:text-left flex flex-col items-center lg:items-start space-y-3.5">
              <div className="flex flex-col sm:flex-row items-center gap-3">
                {hasSafeLogo ? (
                  <img
                    src={institution.logo_url}
                    alt={institution.name}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoError(true)}
                    className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl object-cover border border-white/15 bg-white shrink-0"
                  />
                ) : (
                  <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-br ${tokens.logoFallbackBg} text-white flex items-center justify-center shrink-0`}>
                    <GraduationCap size={20} />
                  </div>
                )}
                <h3 className="text-base sm:text-lg font-black text-white leading-snug">
                  {institution.name}
                </h3>
              </div>

              <p className="text-xs sm:text-sm text-slate-300/80 leading-relaxed line-clamp-2 max-w-lg">
                {aboutText || ps.tagline || copy.footerFallbackDesc}
              </p>

              <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 pt-1">
                {facebookUrl && (
                  <a
                    href={facebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-[#1877F2] border border-white/10 text-slate-200 hover:text-white text-xs font-bold transition-colors"
                  >
                    <svg className="w-3.5 h-3.5 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.78-3.91 1.09 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.89h2.78l-.44 2.91h-2.34V22c4.78-.76 8.43-4.92 8.43-9.94Z" />
                    </svg>
                    <span>ফেসবুক</span>
                  </a>
                )}
                {youtubeUrl && (
                  <a
                    href={youtubeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-[#FF0000] border border-white/10 text-slate-200 hover:text-white text-xs font-bold transition-colors"
                  >
                    <svg className="w-3.5 h-3.5 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M23.5 6.2a3.01 3.01 0 0 0-2.12-2.13C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.52A3.01 3.01 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3.01 3.01 0 0 0 2.12 2.13c1.88.52 9.38.52 9.38.52s7.5 0 9.38-.52a3.01 3.01 0 0 0 2.12-2.13A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8ZM9.6 15.6V8.4L15.85 12 9.6 15.6Z" />
                    </svg>
                    <span>ইউটিউব</span>
                  </a>
                )}
                <a
                  href={googleMapFallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 border border-emerald-400/30 text-emerald-300 hover:text-white text-xs font-bold transition-colors"
                >
                  <MapPin size={13} className="shrink-0" />
                  <span>গুগল ম্যাপ</span>
                </a>
              </div>
            </div>

            {/* Right Zone */}
            <div className="lg:col-span-6 grid grid-cols-2 gap-6">
              <div className="space-y-3">
                <h4 className="text-sm font-black text-white">গুরুত্বপূর্ণ লিংক</h4>
                <ul className="space-y-2 text-xs sm:text-sm font-medium text-slate-300/80">
                  <li>
                    <a
                      href="#home"
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection('home');
                      }}
                      className="hover:text-white transition-colors inline-flex items-center gap-1.5"
                    >
                      <ChevronRight size={14} className={`${tokens.footerChevron} shrink-0`} />
                      <span>হোম</span>
                    </a>
                  </li>
                  <li>
                    <a
                      href="#notices"
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection('notices');
                      }}
                      className="hover:text-white transition-colors inline-flex items-center gap-1.5"
                    >
                      <ChevronRight size={14} className={`${tokens.footerChevron} shrink-0`} />
                      <span>নোটিশ বোর্ড</span>
                    </a>
                  </li>
                  <li>
                    <a
                      href="#results"
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection('results');
                      }}
                      className="hover:text-white transition-colors inline-flex items-center gap-1.5"
                    >
                      <ChevronRight size={14} className={`${tokens.footerChevron} shrink-0`} />
                      <span>ফলাফল</span>
                    </a>
                  </li>
                  <li>
                    <a
                      href="#admission"
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToSection('admission');
                      }}
                      className="hover:text-emerald-300 text-emerald-400 font-bold transition-colors inline-flex items-center gap-1.5"
                    >
                      <ChevronRight size={14} className="shrink-0" />
                      <span>অনলাইন ভর্তি</span>
                    </a>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <h4 className="text-sm font-black text-white">যোগাযোগ</h4>
                <div className="space-y-2.5 text-xs sm:text-sm">
                  {institution.phone && (
                    <a
                      href={`tel:${institution.phone}`}
                      className="flex items-center gap-2 text-white font-bold hover:text-emerald-300 transition-colors"
                    >
                      <Phone size={14} className="text-emerald-400 shrink-0" />
                      <span className="tabular-nums truncate">{institution.phone}</span>
                    </a>
                  )}
                  {institution.contact_email && (
                    <a
                      href={`mailto:${institution.contact_email}`}
                      className="flex items-start gap-2 text-slate-300 hover:text-white transition-colors break-all"
                    >
                      <Mail size={14} className="text-sky-400 shrink-0 mt-0.5" />
                      <span>{institution.contact_email}</span>
                    </a>
                  )}
                  {officeHours && (
                    <div className="flex items-start gap-2 text-slate-300">
                      <Clock size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                      <span className="leading-snug">{officeHours}</span>
                    </div>
                  )}
                  {institution.address && (
                    <div className="flex items-start gap-2 text-slate-300/80">
                      <MapPin size={14} className="text-sky-400 shrink-0 mt-0.5" />
                      <span className="leading-snug">{institution.address}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Powered By Bar */}
        <div className="border-t border-white/10">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400 text-center sm:text-left">
            <span>
              © {toBnDigit(new Date().getFullYear())} {institution.name}। সর্বস্বত্ব সংরক্ষিত।
            </span>
            <a
              href="https://tech.deenora.app/"
              target="_blank"
              rel="noopener"
              className="text-slate-400 hover:text-white transition-colors font-medium leading-relaxed"
            >
              Powered by Deenora (দিনোরা) — শিক্ষাপ্রতিষ্ঠান ম্যানেজমেন্ট সফটওয়্যার
            </a>
          </div>
        </div>
      </footer>

      {/* Welcome Notice Popup Modal (Auto-shown once per session when notices exist) */}
      {showWelcomeNoticePopup && notices.length > 0 && (() => {
        const popupNotices = notices.slice(0, 3);
        const safeIdx = Math.min(welcomeNoticeIdx, popupNotices.length - 1);
        const popupNotice = popupNotices[safeIdx];
        if (!popupNotice) return null;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
            onClick={() => setShowWelcomeNoticePopup(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
            >
              {/* Top Gradient Header Bar */}
              <div className={`bg-gradient-to-r ${tokens.admissionBanner} text-white px-5 py-4 flex items-center justify-between gap-3`}>
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
                    {hasSafeLogo ? (
                      <img
                        src={institution.logo_url}
                        alt={institution.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Building2 size={20} className="text-white" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur-xs text-[10px] font-black tracking-wide uppercase mb-1">
                      <span className="w-2 h-2 rounded-full bg-amber-300 animate-pulse" />
                      <span>জরুরি নোটিশ</span>
                    </div>
                    <p className="text-xs sm:text-sm font-black truncate text-white/95">
                      {institution.name}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWelcomeNoticePopup(false)}
                  aria-label="বন্ধ করুন"
                  className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Notice Content */}
              <div className="p-5 sm:p-6 space-y-3">
                <div>
                  <h3 className={`text-base sm:text-lg font-black leading-snug ${tokens.headingColor}`}>
                    {popupNotice.title}
                  </h3>
                  <div className={`flex items-center gap-1.5 text-xs font-bold mt-1.5 tabular-nums ${tokens.secondaryAccentText}`}>
                    <Clock size={13} />
                    <span>{formatBnDate(popupNotice.created_at)}</span>
                  </div>
                </div>

                <div className="max-h-[42vh] overflow-y-auto pr-1 rounded-2xl bg-slate-50 border border-slate-100 p-4">
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {popupNotice.message}
                  </p>
                </div>

                {/* Prev / Dots / Next controls for up to 3 latest notices */}
                {popupNotices.length > 1 && (
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setWelcomeNoticeIdx((prev) => (prev - 1 + popupNotices.length) % popupNotices.length)
                      }
                      className="h-8 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-black text-slate-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ChevronLeft size={14} />
                      <span>পূর্ববর্তী</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      {popupNotices.map((n, idx) => (
                        <button
                          key={n.id || idx}
                          type="button"
                          onClick={() => setWelcomeNoticeIdx(idx)}
                          aria-label={`নোটিশ ${idx + 1}`}
                          className={`h-2 rounded-full transition-all cursor-pointer ${
                            idx === safeIdx ? `w-6 ${tokens.headerCta.split(' ')[0]}` : 'w-2 bg-slate-300 hover:bg-slate-400'
                          }`}
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setWelcomeNoticeIdx((prev) => (prev + 1) % popupNotices.length)}
                      className="h-8 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-black text-slate-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>পরবর্তী</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowWelcomeNoticePopup(false);
                    setTimeout(() => scrollToSection('notices'), 60);
                  }}
                  className={`h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors ${tokens.accentText}`}
                >
                  <Megaphone size={14} />
                  <span>সব নোটিশ দেখুন</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWelcomeNoticePopup(false)}
                  className={`h-10 px-5 rounded-xl text-xs font-black cursor-pointer transition-all ${tokens.headerCta}`}
                >
                  বন্ধ করুন
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Notice Reader Modal */}
      {activeNotice && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setActiveNotice(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <h3 className={`text-base sm:text-lg font-black ${tokens.headingColor}`}>
                  {activeNotice.title}
                </h3>
                <p className="text-xs font-bold text-slate-400 mt-0.5 tabular-nums">
                  {formatBnDate(activeNotice.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveNotice(null)}
                aria-label="বন্ধ করুন"
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-6 max-h-[65vh] overflow-y-auto">
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {activeNotice.message}
              </p>
            </div>
            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setActiveNotice(null)}
                className={`h-10 px-5 rounded-xl text-xs font-black cursor-pointer ${tokens.headerCta}`}
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gallery Lightbox Modal */}
      {lightboxImage && (() => {
        const currentLightboxIdx = galleryUrls.indexOf(lightboxImage);
        const canCycleGallery = currentLightboxIdx !== -1 && galleryUrls.length > 1;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
            onClick={() => setLightboxImage(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-3xl w-full rounded-3xl overflow-hidden bg-slate-900 border border-slate-700 shadow-2xl"
            >
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="বন্ধ করুন"
                className="absolute top-3 right-3 z-10 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-950 text-white flex items-center justify-center cursor-pointer"
              >
                <X size={20} />
              </button>
              {canCycleGallery && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage(
                        galleryUrls[(currentLightboxIdx - 1 + galleryUrls.length) % galleryUrls.length]
                      )
                    }
                    aria-label="পূর্ববর্তী ছবি"
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-950 text-white flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage(
                        galleryUrls[(currentLightboxIdx + 1) % galleryUrls.length]
                      )
                    }
                    aria-label="পরবর্তী ছবি"
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-950 text-white flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight size={20} />
                  </button>
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded-full bg-slate-950/75 text-white text-xs font-black tabular-nums">
                    {toBnDigit(currentLightboxIdx + 1)} / {toBnDigit(galleryUrls.length)}
                  </div>
                </>
              )}
              <img
                src={lightboxImage}
                alt={institution.name}
                referrerPolicy="no-referrer"
                className="w-full max-h-[82vh] object-contain bg-slate-950"
              />
            </div>
          </div>
        );
      })()}

      {/* Official Academic Transcript (Marksheet) Modal & Hidden A4 PDF Export */}
      <PublicMarksheetModal
        ref={marksheetRef}
        isOpen={showMarksheetModal}
        onClose={() => setShowMarksheetModal(false)}
        result={resultData}
        fallbackInstitution={{
          name: institution.name,
          address: institution.address,
          logo_url: institution.logo_url,
          institute_code: institution.institute_code,
          institution_type: institution.institution_type,
          principal_name: principalName,
          principal_title: principalTitle,
        }}
        onDownloadStateChange={setDownloadingMarksheetLang}
      />
    </div>
  );
};

export default PublicInstitutionSite;
