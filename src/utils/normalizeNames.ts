const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function convertBnDigitsToEn(input: string): string {
  return String(input || '').replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

export function normalizeComparableName(input: string | null | undefined): string {
  return convertBnDigitsToEn(String(input ?? ''))
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeAcademicYearName(name: string | null | undefined): string {
  return normalizeComparableName(name);
}

export function normalizeFeeStructureName(name: string | null | undefined): string {
  return normalizeComparableName(name);
}

export function normalizeExamName(name: string | null | undefined): string {
  return normalizeComparableName(name);
}
