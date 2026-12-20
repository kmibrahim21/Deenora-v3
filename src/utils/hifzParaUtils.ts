import { toBnDigit } from './calendarUtils';

export type ParaPresetKey =
  | 'first_half'
  | 'last_half'
  | '1_para'
  | '1_5_para'
  | '2_para'
  | '3_para';

export interface MultiParaRange {
  paraFrom: number | '';
  paraTo: number | '';
  pageFrom: number | '';
  pageTo: number | '';
}

export interface ParsedSabaqInfo {
  paraFrom: number | null;
  paraTo: number | null;
  isMultiPara: boolean;
  pageFrom: number | null;
  pageTo: number | null;
  cleanSurahName: string;
  totalPages: number;
}

export const toEnDigits = (str: string): string =>
  String(str || '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

export const clampInt = (val: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(val)));

export const advancePara = (startPara: number, offset: number): number => {
  const base = clampInt(startPara, 1, 30);
  const safeOffset = Math.max(0, Math.round(offset));
  return ((base - 1 + safeOffset) % 30) + 1;
};

export const calcParaSpan = (paraFrom: number, paraTo: number): number => {
  const f = clampInt(paraFrom, 1, 30);
  const t = clampInt(paraTo, 1, 30);
  return t >= f ? t - f : 30 - f + t;
};

export const shiftParaToOnStartChange = (
  oldFrom: number | '',
  oldTo: number | '',
  newFrom: number | ''
): number | '' => {
  if (newFrom === '') return '';
  if (oldFrom === '' || oldTo === '' || oldTo === oldFrom) return newFrom;
  const span = calcParaSpan(oldFrom, oldTo);
  return advancePara(newFrom, span);
};

export const calcMultiParaPages = (
  paraFrom: number | '',
  paraTo: number | '',
  pageFrom: number | '',
  pageTo: number | ''
): number => {
  const hasStartPara = paraFrom !== '' && !Number.isNaN(Number(paraFrom));
  const effEndPara =
    paraTo !== '' && !Number.isNaN(Number(paraTo)) ? Number(paraTo) : hasStartPara ? Number(paraFrom) : null;

  if (hasStartPara && effEndPara !== null && Number(paraFrom) !== effEndPara) {
    const span = calcParaSpan(Number(paraFrom), effEndPara);
    const pFrom = pageFrom === '' ? 1 : clampInt(Number(pageFrom), 1, 20);
    const pTo = pageTo === '' ? 20 : clampInt(Number(pageTo), 1, 20);
    return Math.max(1, span * 20 + (pTo - pFrom + 1));
  }

  if (pageFrom === '' && pageTo === '') return 0;
  const f = Number(pageFrom === '' ? pageTo : pageFrom);
  const t = Number(pageTo === '' ? f : pageTo);
  if (Number.isNaN(f) || Number.isNaN(t)) return 0;
  return Math.max(1, Math.abs(t - f) + 1);
};

export const formatParaQuantity = (totalPages: number, isBn: boolean): string => {
  if (!totalPages || totalPages <= 0) return '';
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));

  if (totalPages === 10) {
    return isBn ? 'আধা পারা' : '0.5 Para';
  }
  if (totalPages % 20 === 0) {
    const paras = totalPages / 20;
    return isBn ? `${fmt(paras)} পারা` : `${paras} Para`;
  }
  if (totalPages % 20 === 10) {
    const whole = Math.floor(totalPages / 20);
    return isBn ? `${fmt(whole)}.৫ পারা` : `${whole}.5 Para`;
  }
  const fullParas = Math.floor(totalPages / 20);
  const remPages = totalPages % 20;
  if (fullParas > 0) {
    return isBn
      ? `${fmt(fullParas)} পারা ${fmt(remPages)} পৃঃ`
      : `${fullParas} Para ${remPages}p`;
  }
  return isBn ? `${fmt(remPages)} পৃষ্ঠা` : `${remPages} Pages`;
};

export const computeParaPresetRange = (
  currentParaFrom: number | '',
  preset: ParaPresetKey
): { paraFrom: number; paraTo: number; pageFrom: number; pageTo: number } => {
  const basePara =
    currentParaFrom !== '' && !Number.isNaN(Number(currentParaFrom))
      ? clampInt(Number(currentParaFrom), 1, 30)
      : 1;

  switch (preset) {
    case 'first_half':
      return { paraFrom: basePara, paraTo: basePara, pageFrom: 1, pageTo: 10 };
    case 'last_half':
      return { paraFrom: basePara, paraTo: basePara, pageFrom: 11, pageTo: 20 };
    case '1_para':
      return { paraFrom: basePara, paraTo: basePara, pageFrom: 1, pageTo: 20 };
    case '1_5_para':
      return { paraFrom: basePara, paraTo: advancePara(basePara, 1), pageFrom: 1, pageTo: 10 };
    case '2_para':
      return { paraFrom: basePara, paraTo: advancePara(basePara, 1), pageFrom: 1, pageTo: 20 };
    case '3_para':
      return { paraFrom: basePara, paraTo: advancePara(basePara, 2), pageFrom: 1, pageTo: 20 };
  }
};

export const isParaPresetActive = (
  range: MultiParaRange,
  preset: ParaPresetKey
): boolean => {
  if (range.pageFrom === '' || range.pageTo === '') return false;
  const effFrom = range.paraFrom !== '' ? Number(range.paraFrom) : null;
  const effTo = range.paraTo !== '' ? Number(range.paraTo) : effFrom;

  if (preset === 'first_half') {
    return effFrom === effTo && range.pageFrom === 1 && range.pageTo === 10;
  }
  if (preset === 'last_half') {
    return effFrom === effTo && range.pageFrom === 11 && range.pageTo === 20;
  }
  if (preset === '1_para') {
    return effFrom === effTo && range.pageFrom === 1 && range.pageTo === 20;
  }
  if (effFrom === null || effTo === null) return false;

  const span = calcParaSpan(effFrom, effTo);
  if (preset === '1_5_para') return span === 1 && range.pageFrom === 1 && range.pageTo === 10;
  if (preset === '2_para') return span === 1 && range.pageFrom === 1 && range.pageTo === 20;
  if (preset === '3_para') return span === 2 && range.pageFrom === 1 && range.pageTo === 20;
  return false;
};

// ===================== NEW SABAQ (নতুন সবক) =====================

const MULTI_PARA_PREFIX_EN_RE =
  /^(?:পারা|para)\s*(\d+)\s*[–\-—]\s*(\d+)(?:\s*\([^)]*\))?(?:\s*[·•,|]\s*)?/i;

export const parseSabaqRecord = (record: {
  para_no?: number | null;
  page_from?: number | null;
  page_to?: number | null;
  surah_name?: string | null;
}): ParsedSabaqInfo => {
  const rawSurah = String(record.surah_name || '').trim();
  const enSurah = toEnDigits(rawSurah);
  const match = enSurah.match(MULTI_PARA_PREFIX_EN_RE);

  let paraFrom: number | null =
    record.para_no != null && !Number.isNaN(Number(record.para_no))
      ? clampInt(Number(record.para_no), 1, 30)
      : null;
  let paraTo: number | null = paraFrom;
  let cleanSurahName = rawSurah;

  if (match) {
    const mFrom = parseInt(match[1], 10);
    const mTo = parseInt(match[2], 10);
    if (mFrom >= 1 && mFrom <= 30 && mTo >= 1 && mTo <= 30) {
      if (paraFrom === null) paraFrom = mFrom;
      paraTo = mTo;
      cleanSurahName = rawSurah.slice(match[0].length).trim();
    }
  }

  const pageFrom =
    record.page_from != null && !Number.isNaN(Number(record.page_from))
      ? Number(record.page_from)
      : null;
  const pageTo =
    record.page_to != null && !Number.isNaN(Number(record.page_to))
      ? Number(record.page_to)
      : null;

  const isMultiPara = paraFrom !== null && paraTo !== null && paraFrom !== paraTo;
  const totalPages = calcMultiParaPages(
    paraFrom ?? '',
    paraTo ?? '',
    pageFrom ?? '',
    pageTo ?? ''
  );

  return {
    paraFrom,
    paraTo,
    isMultiPara,
    pageFrom,
    pageTo,
    cleanSurahName,
    totalPages,
  };
};

export const encodeSabaqSurahField = (
  paraFrom: number | '',
  paraTo: number | '',
  pageFrom: number | '',
  pageTo: number | '',
  userSurahName: string
): string | null => {
  const trimmedSurah = (userSurahName || '').trim();
  const isMulti = paraFrom !== '' && paraTo !== '' && Number(paraFrom) !== Number(paraTo);
  if (!isMulti) {
    return trimmedSurah || null;
  }

  const totalPages = calcMultiParaPages(paraFrom, paraTo, pageFrom, pageTo);
  const qtyBn = formatParaQuantity(totalPages, true);
  const prefix = `পারা ${toBnDigit(paraFrom)}–${toBnDigit(paraTo)}${qtyBn ? ` (${qtyBn})` : ''}`;
  return trimmedSurah ? `${prefix} · ${trimmedSurah}` : prefix;
};

export const formatSabaqSummary = (
  record: {
    para_no?: number | null;
    page_from?: number | null;
    page_to?: number | null;
    surah_name?: string | null;
    lines_count?: number | null;
  },
  isBn: boolean,
  options?: { includeLines?: boolean; includeSurah?: boolean }
): {
  paraText: string;
  pageText: string;
  quantityText: string;
  mainSummary: string;
  cleanSurahName: string;
  parsed: ParsedSabaqInfo;
} => {
  const parsed = parseSabaqRecord(record);
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));

  let paraText = '';
  let pageText = '';
  let quantityText = '';

  if (parsed.isMultiPara && parsed.paraFrom !== null && parsed.paraTo !== null) {
    paraText = `${isBn ? 'পারা' : 'Para'} ${fmt(parsed.paraFrom)}–${fmt(parsed.paraTo)}`;
    quantityText = formatParaQuantity(parsed.totalPages, isBn);

    const effFrom = parsed.pageFrom ?? 1;
    const effTo = parsed.pageTo ?? 20;
    const isFullParas = effFrom === 1 && effTo === 20;
    if (!isFullParas) {
      pageText = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(effFrom)}→${fmt(effTo)}`;
    }
  } else {
    if (parsed.paraFrom !== null) {
      paraText = `${isBn ? 'পারা' : 'Para'} ${fmt(parsed.paraFrom)}`;
    }
    if (parsed.pageFrom !== null && parsed.pageTo !== null) {
      pageText = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(parsed.pageFrom)}${
        parsed.pageTo !== parsed.pageFrom ? `–${fmt(parsed.pageTo)}` : ''
      }`;
    } else if (parsed.pageFrom !== null) {
      pageText = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(parsed.pageFrom)}`;
    }
  }

  const linePart =
    options?.includeLines && record.lines_count != null && record.lines_count > 0
      ? `${fmt(record.lines_count)} ${isBn ? 'লাইন' : 'lines'}`
      : '';

  let mainSummary = '';
  if (parsed.isMultiPara) {
    const core = [paraText, pageText].filter(Boolean).join(' · ');
    const withQty = quantityText ? `${core} (${quantityText})` : core;
    mainSummary = [
      withQty,
      linePart,
      options?.includeSurah ? parsed.cleanSurahName : '',
    ]
      .filter(Boolean)
      .join(' · ');
  } else {
    mainSummary = [
      paraText,
      pageText,
      linePart,
      options?.includeSurah ? parsed.cleanSurahName : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  return {
    paraText,
    pageText,
    quantityText,
    mainSummary,
    cleanSurahName: parsed.cleanSurahName,
    parsed,
  };
};

export const getCompletedParasFromSabaq = (
  paraFrom: number | null,
  paraTo: number | null,
  pageTo: number | null
): number[] => {
  if (paraFrom === null || paraFrom < 1 || paraFrom > 30) return [];
  const effTo = paraTo !== null && paraTo >= 1 && paraTo <= 30 ? paraTo : paraFrom;

  if (paraFrom === effTo) {
    return pageTo !== null && pageTo >= 20 ? [paraFrom] : [];
  }

  const span = calcParaSpan(paraFrom, effTo);
  const completed: number[] = [];
  for (let i = 0; i < span; i++) {
    completed.push(advancePara(paraFrom, i));
  }
  if (pageTo === null || pageTo >= 20) {
    completed.push(effTo);
  }
  return completed;
};

// ===================== AMUKHTA (আমুখতা) =====================

export const formatAmukhtaAmount = (
  paraFrom: number | '',
  paraTo: number | '',
  from: number | '',
  to: number | '',
  isBn: boolean
): string => {
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));
  const isMulti = paraFrom !== '' && paraTo !== '' && Number(paraFrom) !== Number(paraTo);

  if (isMulti) {
    const pFrom = from === '' ? 1 : clampInt(Number(from), 1, 20);
    const pTo = to === '' ? 20 : clampInt(Number(to), 1, 20);
    const totalPages = calcMultiParaPages(paraFrom, paraTo, pFrom, pTo);
    const qty = formatParaQuantity(totalPages, isBn);
    if (pFrom === 1 && pTo === 20) {
      return qty;
    }
    return `${isBn ? 'পৃঃ' : 'P.'} ${fmt(pFrom)}→${fmt(pTo)}${qty ? ` (${qty})` : ''}`;
  }

  if (from === '' && to === '') return '';
  const f = clampInt(Number(from === '' ? to : from), 1, 20);
  const t = clampInt(Number(to === '' ? f : to), 1, 20);
  const lo = Math.min(f, t);
  const hi = Math.max(f, t);
  if (lo === 1 && hi === 10) return isBn ? 'পৃঃ ১–১০ (প্রথম অর্ধেক)' : 'P. 1-10 (First Half)';
  if (lo === 11 && hi === 20) return isBn ? 'পৃঃ ১১–২০ (শেষ অর্ধেক)' : 'P. 11-20 (Last Half)';
  if (lo === 1 && hi === 20) return isBn ? 'পৃঃ ১–২০ (পূর্ণ পারা)' : 'P. 1-20 (Full Para)';
  if (lo === hi) return `${isBn ? 'পৃঃ' : 'P.'} ${fmt(lo)}`;
  return `${isBn ? 'পৃঃ' : 'P.'} ${fmt(lo)}–${fmt(hi)}`;
};

export const formatAmukhtaParaField = (
  paraFrom: number | '',
  paraTo: number | ''
): string | null => {
  if (paraFrom === '') return null;
  if (paraTo !== '' && Number(paraTo) !== Number(paraFrom)) {
    return `${paraFrom}–${paraTo}`;
  }
  return String(paraFrom);
};

export const formatAmukhtaDisplay = (
  paraRaw?: string | number | null,
  amountRaw?: string | null,
  isBn: boolean = true
): string => {
  const pRaw = paraRaw != null ? String(paraRaw).trim() : '';
  const aRaw = String(amountRaw || '').trim();
  const fmt = (val: string) => (isBn ? toBnDigit(val) : val);

  // If amountRaw already carries the full multi-para range (e.g., integer amukhta_para fallback)
  if (aRaw && /^(?:পারা|para)\s*[\d০-৯]+\s*[–\-—]\s*[\d০-৯]+/i.test(aRaw)) {
    return fmt(aRaw);
  }

  const paraPart = pRaw
    ? /^(?:পারা|para|p\.)/i.test(pRaw)
      ? fmt(pRaw)
      : `${isBn ? 'পারা' : 'Para'} ${fmt(pRaw)}`
    : '';
  const amtPart = aRaw ? fmt(aRaw) : '';
  return [paraPart, amtPart].filter(Boolean).join(' · ');
};

export const parseAmukhtaFields = (
  paraRaw?: string | number | null,
  amountRaw?: string | null
): MultiParaRange => {
  let paraFrom: number | '' = '';
  let paraTo: number | '' = '';

  const enPara = toEnDigits(String(paraRaw ?? '')).trim();
  if (enPara) {
    const rangeMatch = enPara.match(/(\d+)\s*[–\-—]\s*(\d+)/);
    if (rangeMatch) {
      const f = parseInt(rangeMatch[1], 10);
      const t = parseInt(rangeMatch[2], 10);
      if (f >= 1 && f <= 30) paraFrom = f;
      if (t >= 1 && t <= 30) paraTo = t;
    } else {
      const m = enPara.match(/(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n >= 1 && n <= 30) {
          paraFrom = n;
          paraTo = n;
        }
      }
    }
  }

  const amt = toEnDigits(String(amountRaw || '')).trim();
  // Check fallback multi-para range stored inside amountRaw (e.g. "পারা 1–3 · 3 পারা")
  const amtParaRange = amt.match(/(?:পারা|para)\s*(\d+)\s*[–\-—]\s*(\d+)/i);
  if (amtParaRange) {
    const f = parseInt(amtParaRange[1], 10);
    const t = parseInt(amtParaRange[2], 10);
    if (f >= 1 && f <= 30 && t >= 1 && t <= 30) {
      paraFrom = f;
      paraTo = t;
    }
  }

  let pageFrom: number | '' = '';
  let pageTo: number | '' = '';

  if (amt) {
    const arrowMatch = amt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*(?:→|->|to)\s*(\d+)/i);
    const pageDashMatch = amt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*[–\-—]\s*(\d+)/i);
    if (arrowMatch) {
      pageFrom = clampInt(parseInt(arrowMatch[1], 10), 1, 20);
      pageTo = clampInt(parseInt(arrowMatch[2], 10), 1, 20);
    } else if (pageDashMatch) {
      pageFrom = clampInt(parseInt(pageDashMatch[1], 10), 1, 20);
      pageTo = clampInt(parseInt(pageDashMatch[2], 10), 1, 20);
    } else if (paraFrom !== '' && paraTo !== '' && paraFrom !== paraTo) {
      pageFrom = 1;
      pageTo = 20;
    } else {
      const bareRange = amt.match(/(\d+)\s*[–\-—]\s*(\d+)/);
      if (bareRange && !amtParaRange) {
        pageFrom = clampInt(parseInt(bareRange[1], 10), 1, 20);
        pageTo = clampInt(parseInt(bareRange[2], 10), 1, 20);
      } else if (/আধা|half|প্রথম অর্ধেক|first half/i.test(amt)) {
        pageFrom = 1;
        pageTo = 10;
      } else if (/শেষ অর্ধেক|last half/i.test(amt)) {
        pageFrom = 11;
        pageTo = 20;
      } else if (/পূর্ণ|full|1\s*পারা|1\s*para/i.test(amt)) {
        pageFrom = 1;
        pageTo = 20;
      } else {
        const singlePage = amt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)/i);
        if (singlePage) {
          const n = clampInt(parseInt(singlePage[1], 10), 1, 20);
          pageFrom = n;
          pageTo = n;
        }
      }
    }
  }

  return { paraFrom, paraTo, pageFrom, pageTo };
};

// ===================== DAILY TILAWAT (দৈনিক তেলাওয়াত) =====================

export const formatTilawatAmount = (
  paraFrom: number | '',
  paraTo: number | '',
  from: number | '',
  to: number | '',
  isBn: boolean
): string => {
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));
  const isMulti = paraFrom !== '' && paraTo !== '' && Number(paraFrom) !== Number(paraTo);

  if (isMulti) {
    const pFrom = from === '' ? 1 : clampInt(Number(from), 1, 20);
    const pTo = to === '' ? 20 : clampInt(Number(to), 1, 20);
    const totalPages = calcMultiParaPages(paraFrom, paraTo, pFrom, pTo);
    const qty = formatParaQuantity(totalPages, isBn);
    const paraLabel = `${isBn ? 'পারা' : 'Para'} ${fmt(paraFrom)}–${fmt(paraTo)}`;
    if (pFrom === 1 && pTo === 20) {
      return qty ? `${paraLabel} (${qty})` : paraLabel;
    }
    const pagePart = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(pFrom)}→${fmt(pTo)}`;
    return qty ? `${paraLabel} (${pagePart} · ${qty})` : `${paraLabel} (${pagePart})`;
  }

  const paraPart =
    paraFrom !== '' ? `${isBn ? 'পারা' : 'Para'} ${fmt(paraFrom)}` : '';
  if (from === '' && to === '') return paraPart;
  const f = clampInt(Number(from === '' ? to : from), 1, 20);
  const t = clampInt(Number(to === '' ? f : to), 1, 20);
  const lo = Math.min(f, t);
  const hi = Math.max(f, t);
  let rangePart = '';
  if (lo === 1 && hi === 20) {
    rangePart = isBn ? 'পৃঃ ১–২০, পূর্ণ পারা' : 'P. 1-20, Full Para';
  } else if (lo === hi) {
    rangePart = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(lo)}`;
  } else {
    rangePart = `${isBn ? 'পৃঃ' : 'P.'} ${fmt(lo)}–${fmt(hi)}`;
  }
  return paraPart ? `${paraPart} (${rangePart})` : rangePart;
};

export const parseTilawatFields = (amountRaw?: string | null): MultiParaRange => {
  const txt = toEnDigits(String(amountRaw || '')).trim();
  if (!txt) return { paraFrom: '', paraTo: '', pageFrom: '', pageTo: '' };

  let paraFrom: number | '' = '';
  let paraTo: number | '' = '';

  const paraRangeMatch = txt.match(/(?:পারা|para)\s*(\d+)\s*[–\-—]\s*(\d+)/i);
  if (paraRangeMatch) {
    const f = parseInt(paraRangeMatch[1], 10);
    const t = parseInt(paraRangeMatch[2], 10);
    if (f >= 1 && f <= 30) paraFrom = f;
    if (t >= 1 && t <= 30) paraTo = t;
  } else {
    const paraMatch = txt.match(/(?:পারা|para)\s*(\d+)/i);
    if (paraMatch) {
      const p = parseInt(paraMatch[1], 10);
      if (p >= 1 && p <= 30) {
        paraFrom = p;
        paraTo = p;
      }
    }
  }

  let pageFrom: number | '' = '';
  let pageTo: number | '' = '';

  const arrowMatch = txt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*(?:→|->|to)\s*(\d+)/i);
  const rangeMatch = txt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)(?:\s*[–\-—]\s*(\d+))?/i);
  if (arrowMatch) {
    pageFrom = clampInt(parseInt(arrowMatch[1], 10), 1, 20);
    pageTo = clampInt(parseInt(arrowMatch[2], 10), 1, 20);
  } else if (rangeMatch) {
    pageFrom = clampInt(parseInt(rangeMatch[1], 10), 1, 20);
    pageTo = rangeMatch[2] ? clampInt(parseInt(rangeMatch[2], 10), 1, 20) : pageFrom;
  } else if (paraFrom !== '' && paraTo !== '' && paraFrom !== paraTo) {
    pageFrom = 1;
    pageTo = 20;
  } else if (/পূর্ণ|full|1\s*পারা|1\s*para/i.test(txt)) {
    pageFrom = 1;
    pageTo = 20;
  } else if (/10\s*(?:পৃষ্ঠা|page)/i.test(txt)) {
    pageFrom = 1;
    pageTo = 10;
  } else if (/5\s*(?:পৃষ্ঠা|page)/i.test(txt)) {
    pageFrom = 1;
    pageTo = 5;
  }

  return { paraFrom, paraTo, pageFrom, pageTo };
};
