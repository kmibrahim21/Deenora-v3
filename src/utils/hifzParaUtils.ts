import { toBnDigit } from './calendarUtils';

export interface MultiParaSelection {
  paras: number[];
  pageFrom: number | '';
  pageTo: number | '';
}

export interface ParsedSabaqInfo {
  paras: number[];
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

export const normalizeParaList = (paras: number[]): number[] => {
  const unique = new Set<number>();
  for (const p of paras) {
    const n = Math.round(Number(p));
    if (!Number.isNaN(n) && n >= 1 && n <= 30) {
      unique.add(n);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
};

export const isContiguousParas = (paras: number[]): boolean => {
  if (paras.length < 2) return false;
  for (let i = 1; i < paras.length; i++) {
    if (paras[i] !== paras[i - 1] + 1) return false;
  }
  return true;
};

export const formatParaListLabel = (
  paras: number[],
  isBn: boolean,
  withPrefix: boolean = true
): string => {
  const list = normalizeParaList(paras);
  if (list.length === 0) return '';
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));
  const prefix = withPrefix ? `${isBn ? 'পারা' : 'Para'} ` : '';

  if (list.length === 1) {
    return `${prefix}${fmt(list[0])}`;
  }
  if (isContiguousParas(list)) {
    return `${prefix}${fmt(list[0])}–${fmt(list[list.length - 1])}`;
  }
  return `${prefix}${list.map((p) => fmt(p)).join(', ')}`;
};

export const parseParaListString = (raw: string): number[] => {
  const txt = toEnDigits(String(raw || '')).trim();
  if (!txt) return [];

  const result: number[] = [];
  const tokens = txt.split(/[,،]+/);
  for (const token of tokens) {
    const t = token.trim();
    const rangeMatch = t.match(/(\d+)\s*[–\-—]\s*(\d+)/);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = parseInt(rangeMatch[2], 10);
      if (a >= 1 && a <= 30 && b >= 1 && b <= 30) {
        if (b >= a) {
          for (let p = a; p <= b; p++) result.push(p);
        } else {
          for (let p = a; p <= 30; p++) result.push(p);
          for (let p = 1; p <= b; p++) result.push(p);
        }
      }
    } else {
      const single = t.match(/(\d+)/);
      if (single) {
        const n = parseInt(single[1], 10);
        if (n >= 1 && n <= 30) result.push(n);
      }
    }
  }
  return normalizeParaList(result);
};

export const calcMultiParaPages = (
  paras: number[],
  pageFrom: number | '',
  pageTo: number | ''
): number => {
  const list = normalizeParaList(paras);

  if (list.length >= 2) {
    const pFrom = pageFrom === '' ? 1 : clampInt(Number(pageFrom), 1, 20);
    const pTo = pageTo === '' ? 20 : clampInt(Number(pageTo), 1, 20);
    return Math.max(1, (list.length - 1) * 20 + (pTo - pFrom + 1));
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

// ===================== NEW SABAQ (নতুন সবক) =====================

// Matches leading "পারা ১–৩ (...)" or "পারা ১, ২, ৫ (...)" stored in surah_name for multi-para entries
const MULTI_PARA_PREFIX_EN_RE =
  /^(?:পারা|para)\s*(\d+(?:\s*(?:[–\-—]|,)\s*\d+)+)(?:\s*\([^)]*\))?(?:\s*[·•,|]\s*)?/i;

export const parseSabaqRecord = (record: {
  para_no?: number | null;
  page_from?: number | null;
  page_to?: number | null;
  surah_name?: string | null;
}): ParsedSabaqInfo => {
  const rawSurah = String(record.surah_name || '').trim();
  const enSurah = toEnDigits(rawSurah);
  const match = enSurah.match(MULTI_PARA_PREFIX_EN_RE);

  const singlePara =
    record.para_no != null && !Number.isNaN(Number(record.para_no))
      ? clampInt(Number(record.para_no), 1, 30)
      : null;

  let paras: number[] = singlePara !== null ? [singlePara] : [];
  let cleanSurahName = rawSurah;

  if (match) {
    const parsedList = parseParaListString(match[1]);
    if (parsedList.length >= 2) {
      paras = parsedList;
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

  const paraFrom = paras.length > 0 ? paras[0] : null;
  const paraTo = paras.length > 0 ? paras[paras.length - 1] : null;
  const isMultiPara = paras.length >= 2;
  const totalPages = calcMultiParaPages(paras, pageFrom ?? '', pageTo ?? '');

  return {
    paras,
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
  paras: number[],
  pageFrom: number | '',
  pageTo: number | '',
  userSurahName: string
): string | null => {
  const list = normalizeParaList(paras);
  const trimmedSurah = (userSurahName || '').trim();
  if (list.length < 2) {
    return trimmedSurah || null;
  }

  const totalPages = calcMultiParaPages(list, pageFrom, pageTo);
  const qtyBn = formatParaQuantity(totalPages, true);
  const paraLabel = formatParaListLabel(list, true, true);
  const prefix = `${paraLabel}${qtyBn ? ` (${qtyBn})` : ''}`;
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

  if (parsed.isMultiPara) {
    paraText = formatParaListLabel(parsed.paras, isBn, true);
    quantityText = formatParaQuantity(parsed.totalPages, isBn);

    const effFrom = parsed.pageFrom ?? 1;
    const effTo = parsed.pageTo ?? 20;
    const isFullParas = effFrom === 1 && effTo === 20;
    if (!isFullParas) {
      pageText =
        effFrom === 1
          ? isBn
            ? `শেষ পৃঃ ${fmt(effTo)}`
            : `End P. ${fmt(effTo)}`
          : `${isBn ? 'পৃঃ' : 'P.'} ${fmt(effFrom)}→${fmt(effTo)}`;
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
  paras: number[],
  pageTo: number | null
): number[] => {
  const list = normalizeParaList(paras);
  if (list.length === 0) return [];
  if (list.length === 1) {
    return pageTo !== null && pageTo >= 20 ? [list[0]] : [];
  }
  const completed = list.slice(0, -1);
  if (pageTo === null || pageTo >= 20) {
    completed.push(list[list.length - 1]);
  }
  return completed;
};

// ===================== AMUKHTA (আমুখতা) =====================

export const formatAmukhtaParaField = (paras: number[]): string | null => {
  const list = normalizeParaList(paras);
  if (list.length === 0) return null;
  return formatParaListLabel(list, false, false);
};

export const formatAmukhtaAmount = (
  paras: number[],
  from: number | '',
  to: number | '',
  isBn: boolean
): string => {
  const list = normalizeParaList(paras);
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));

  if (list.length >= 2) {
    const pFrom = from === '' ? 1 : clampInt(Number(from), 1, 20);
    const pTo = to === '' ? 20 : clampInt(Number(to), 1, 20);
    const totalPages = calcMultiParaPages(list, pFrom, pTo);
    const qty = formatParaQuantity(totalPages, isBn);
    if (pFrom === 1 && pTo === 20) {
      return qty;
    }
    const pagePart =
      pFrom === 1
        ? isBn
          ? `শেষ পৃঃ ${fmt(pTo)}`
          : `End P. ${fmt(pTo)}`
        : `${isBn ? 'পৃঃ' : 'P.'} ${fmt(pFrom)}→${fmt(pTo)}`;
    return qty ? `${pagePart} (${qty})` : pagePart;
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

export const formatAmukhtaDisplay = (
  paraRaw?: string | number | null,
  amountRaw?: string | null,
  isBn: boolean = true
): string => {
  const pRaw = paraRaw != null ? String(paraRaw).trim() : '';
  const aRaw = String(amountRaw || '').trim();
  const fmt = (val: string) => (isBn ? toBnDigit(val) : val);

  // If amountRaw already carries the full multi-para range (integer amukhta_para fallback)
  if (aRaw && /^(?:পারা|para)\s*[\d০-৯]+\s*(?:[–\-—]|,)\s*[\d০-৯]+/i.test(aRaw)) {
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
): MultiParaSelection => {
  let paras = parseParaListString(String(paraRaw ?? ''));

  const amt = toEnDigits(String(amountRaw || '')).trim();
  const amtParaMatch = amt.match(/(?:পারা|para)\s*(\d+(?:\s*(?:[–\-—]|,)\s*\d+)+)/i);
  if (amtParaMatch) {
    const parsedFromAmt = parseParaListString(amtParaMatch[1]);
    if (parsedFromAmt.length >= 2) {
      paras = parsedFromAmt;
    }
  }

  let pageFrom: number | '' = '';
  let pageTo: number | '' = '';

  if (amt) {
    const endPageMatch = amt.match(/(?:শেষ\s*পৃঃ|end\s*p\.?)\s*(\d+)/i);
    const arrowMatch = amt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*(?:→|->|to)\s*(\d+)/i);
    const pageDashMatch = amt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*[–\-—]\s*(\d+)/i);
    if (endPageMatch) {
      pageFrom = 1;
      pageTo = clampInt(parseInt(endPageMatch[1], 10), 1, 20);
    } else if (arrowMatch) {
      pageFrom = clampInt(parseInt(arrowMatch[1], 10), 1, 20);
      pageTo = clampInt(parseInt(arrowMatch[2], 10), 1, 20);
    } else if (pageDashMatch) {
      pageFrom = clampInt(parseInt(pageDashMatch[1], 10), 1, 20);
      pageTo = clampInt(parseInt(pageDashMatch[2], 10), 1, 20);
    } else if (paras.length >= 2) {
      pageFrom = 1;
      pageTo = 20;
    } else {
      const bareRange = amt.match(/(\d+)\s*[–\-—]\s*(\d+)/);
      if (bareRange && !amtParaMatch) {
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

  return { paras, pageFrom, pageTo };
};

// ===================== DAILY TILAWAT (দৈনিক তেলাওয়াত) =====================

export const formatTilawatAmount = (
  paras: number[],
  from: number | '',
  to: number | '',
  isBn: boolean
): string => {
  const list = normalizeParaList(paras);
  const fmt = (n: number | string) => (isBn ? toBnDigit(n) : String(n));

  if (list.length >= 2) {
    const pFrom = from === '' ? 1 : clampInt(Number(from), 1, 20);
    const pTo = to === '' ? 20 : clampInt(Number(to), 1, 20);
    const totalPages = calcMultiParaPages(list, pFrom, pTo);
    const qty = formatParaQuantity(totalPages, isBn);
    const paraLabel = formatParaListLabel(list, isBn, true);
    if (pFrom === 1 && pTo === 20) {
      return qty ? `${paraLabel} (${qty})` : paraLabel;
    }
    const pagePart =
      pFrom === 1
        ? isBn
          ? `শেষ পৃঃ ${fmt(pTo)}`
          : `End P. ${fmt(pTo)}`
        : `${isBn ? 'পৃঃ' : 'P.'} ${fmt(pFrom)}→${fmt(pTo)}`;
    return qty ? `${paraLabel} (${pagePart} · ${qty})` : `${paraLabel} (${pagePart})`;
  }

  const paraPart = list.length === 1 ? `${isBn ? 'পারা' : 'Para'} ${fmt(list[0])}` : '';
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

export const parseTilawatFields = (amountRaw?: string | null): MultiParaSelection => {
  const txt = toEnDigits(String(amountRaw || '')).trim();
  if (!txt) return { paras: [], pageFrom: '', pageTo: '' };

  let paras: number[] = [];
  const multiParaMatch = txt.match(/(?:পারা|para)\s*(\d+(?:\s*(?:[–\-—]|,)\s*\d+)+)/i);
  if (multiParaMatch) {
    paras = parseParaListString(multiParaMatch[1]);
  } else {
    const singleParaMatch = txt.match(/(?:পারা|para)\s*(\d+)/i);
    if (singleParaMatch) {
      const p = parseInt(singleParaMatch[1], 10);
      if (p >= 1 && p <= 30) paras = [p];
    }
  }

  let pageFrom: number | '' = '';
  let pageTo: number | '' = '';

  const endPageMatch = txt.match(/(?:শেষ\s*পৃঃ|end\s*p\.?)\s*(\d+)/i);
  const arrowMatch = txt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)\s*(?:→|->|to)\s*(\d+)/i);
  const rangeMatch = txt.match(/(?:পৃঃ|পৃষ্ঠা|p\.?)\s*(\d+)(?:\s*[–\-—]\s*(\d+))?/i);
  if (endPageMatch) {
    pageFrom = 1;
    pageTo = clampInt(parseInt(endPageMatch[1], 10), 1, 20);
  } else if (arrowMatch) {
    pageFrom = clampInt(parseInt(arrowMatch[1], 10), 1, 20);
    pageTo = clampInt(parseInt(arrowMatch[2], 10), 1, 20);
  } else if (rangeMatch) {
    pageFrom = clampInt(parseInt(rangeMatch[1], 10), 1, 20);
    pageTo = rangeMatch[2] ? clampInt(parseInt(rangeMatch[2], 10), 1, 20) : pageFrom;
  } else if (paras.length >= 2) {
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

  return { paras, pageFrom, pageTo };
};
