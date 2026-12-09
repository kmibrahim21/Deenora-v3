import * as XLSX from 'xlsx';
import { downloadBlob } from './fileDownloader';

export interface ParsedExcelStudentRow {
  rowNumber: number;
  className: string;
  roll: number | null;
  studentName: string;
  guardianName: string;
  fatherName: string;
  motherName: string;
  phone: string;
  phone2: string;
  section: string;
  admissionNumber: string;
  address: string;
  dob: string | null;
  nameEn: string;
  regNo: string;
  bioId: string;
  isValid: boolean;
  warnings: string[];
  isDuplicateInFile: boolean;
}

export interface ParsedExcelResult {
  rows: ParsedExcelStudentRow[];
  validRows: ParsedExcelStudentRow[];
  invalidRows: ParsedExcelStudentRow[];
  uniqueClasses: string[];
  hasHeaderRow: boolean;
  detectedColumns: string[];
  duplicateInFileCount: number;
}

const BN_TO_EN_DIGITS: Record<string, string> = {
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

export function normalizeExcelDigits(val: unknown): string {
  return String(val ?? '')
    .replace(/[০-৯]/g, (ch) => BN_TO_EN_DIGITS[ch] || ch)
    .trim();
}

export function normalizePhoneForCompare(val: unknown): string {
  const digits = normalizeExcelDigits(val).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('880') && digits.length >= 13) return digits.slice(2);
  return digits;
}

export function excelDateToISO(serial: unknown): string | null {
  if (serial === null || serial === undefined) return null;

  if (serial instanceof Date) {
    if (isNaN(serial.getTime())) return null;
    const year = serial.getFullYear();
    const month = String(serial.getMonth() + 1).padStart(2, '0');
    const day = String(serial.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  let str = String(serial)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u00A0]/g, ' ')
    .trim();

  if (!str) return null;

  str = normalizeExcelDigits(str);

  if (str.includes('T')) str = str.split('T')[0].trim();
  else if (str.includes(' ')) str = str.split(' ')[0].trim();

  const ymdMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10);
    const d = parseInt(ymdMatch[3], 10);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const num = Number(str);
  if (!isNaN(num) && num > 1000 && num < 100000) {
    const utcDays = Math.floor(num - 25569);
    const dateUtc = new Date(utcDays * 86400 * 1000);
    if (!isNaN(dateUtc.getTime())) {
      const year = dateUtc.getUTCFullYear();
      const month = String(dateUtc.getUTCMonth() + 1).padStart(2, '0');
      const day = String(dateUtc.getUTCDate()).padStart(2, '0');
      if (year >= 1900 && year <= 2100) {
        return `${year}-${month}-${day}`;
      }
    }
  }

  const parsedDate = new Date(str);
  if (!isNaN(parsedDate.getTime())) {
    const y = parsedDate.getFullYear();
    const m = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const d = String(parsedDate.getDate()).padStart(2, '0');
    if (y >= 1900 && y <= 2100) return `${y}-${m}-${d}`;
  }

  return null;
}

const HEADER_RULES: Array<{ field: string; pattern: RegExp }> = [
  { field: 'className', pattern: /^(class|class name|marhala|শ্রেণি|শ্রেণী|মারহালা|ক্লাস)$/ },
  { field: 'roll', pattern: /^(roll|roll no|roll number|রোল|রোল নং|রোল নম্বর)$/ },
  { field: 'studentName', pattern: /^(student name|student|name|শিক্ষার্থীর নাম|নাম|ছাত্রের নাম|ছাত্রীর নাম)$/ },
  { field: 'guardianName', pattern: /^(guardian name|guardian|অভিভাবকের নাম|অভিভাবক)$/ },
  { field: 'fatherName', pattern: /^(father name|father's name|পিতার নাম|বাবার নাম)$/ },
  { field: 'motherName', pattern: /^(mother name|mother's name|মাতার নাম|মায়ের নাম)$/ },
  { field: 'phone', pattern: /^(phone 1|phone|mobile|mobile 1|guardian phone|মোবাইল|ফোন|ফোন ১|মোবাইল ১|মোবাইল নম্বর)$/ },
  { field: 'phone2', pattern: /^(phone 2|mobile 2|guardian phone 2|ফোন ২|মোবাইল ২)$/ },
  { field: 'section', pattern: /^(section|group|শাখা|বিভাগ)$/ },
  { field: 'admissionNumber', pattern: /^(admission id|admission no|admission number|ভর্তি নং|ভর্তি আইডি)$/ },
  { field: 'address', pattern: /^(address|ঠিকানা)$/ },
  { field: 'dob', pattern: /^(date of birth|dob|birth date|জন্ম তারিখ)$/ },
  { field: 'nameEn', pattern: /^(english name|name en|ইংরেজি নাম)$/ },
  { field: 'regNo', pattern: /reg|রেজি/ },
  { field: 'bioId', pattern: /bio|বায়ো|বায়ো/ },
];

export function parseStudentExcelBuffer(buffer: ArrayBuffer): ParsedExcelResult {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('এক্সেল ফাইলে কোনো শিট পাওয়া যায়নি');
  }

  const sheet = workbook.Sheets[sheetName];
  const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 'A', defval: '' }) as Record<string, any>[];
  if (!jsonData || jsonData.length === 0) {
    throw new Error('এক্সেল ফাইলটি খালি');
  }

  const headerRow = jsonData[0] || {};
  const colMap: Record<string, string> = {};

  Object.keys(headerRow).forEach((key) => {
    const val = String(headerRow[key] || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    if (!val) return;
    for (const rule of HEADER_RULES) {
      if (!colMap[rule.field] && rule.pattern.test(val)) {
        colMap[rule.field] = key;
        break;
      }
    }
  });

  const hasHeaderRow = Object.keys(colMap).length >= 2;
  const rawRows = hasHeaderRow ? jsonData.slice(1) : jsonData;

  const getCell = (row: Record<string, any>, field: string, fallbackCol?: string): any => {
    if (hasHeaderRow) {
      return colMap[field] ? row[colMap[field]] : '';
    }
    return fallbackCol ? row[fallbackCol] : '';
  };

  const seenRollKeys = new Set<string>();
  const seenNamePhoneKeys = new Set<string>();
  const classSet = new Set<string>();
  const parsedRows: ParsedExcelStudentRow[] = [];
  let duplicateInFileCount = 0;

  rawRows.forEach((row, idx) => {
    const rowNumber = hasHeaderRow ? idx + 2 : idx + 1;
    const className = String(getCell(row, 'className', 'A') || '').trim();
    const rawRoll = normalizeExcelDigits(getCell(row, 'roll', 'B') || '');
    const parsedRoll = rawRoll ? parseInt(rawRoll, 10) : NaN;
    const roll = !isNaN(parsedRoll) && parsedRoll >= 0 ? parsedRoll : null;
    const studentName = String(getCell(row, 'studentName', 'C') || '').trim();
    const fatherName = String(getCell(row, 'fatherName') || '').trim();
    const motherName = String(getCell(row, 'motherName') || '').trim();
    const guardianNameRaw = String(getCell(row, 'guardianName', 'D') || '').trim();
    const guardianName = guardianNameRaw || fatherName;
    const phone = normalizeExcelDigits(getCell(row, 'phone', 'E') || '').replace(/\s+/g, '');
    const phone2 = normalizeExcelDigits(getCell(row, 'phone2', 'F') || '').replace(/\s+/g, '');
    const section = String(getCell(row, 'section', 'G') || '').trim();
    const admissionNumber = String(getCell(row, 'admissionNumber', 'H') || '').trim();
    const address = String(getCell(row, 'address', 'I') || '').trim();
    const dob = excelDateToISO(getCell(row, 'dob', 'J'));
    const nameEn = String(getCell(row, 'nameEn', 'K') || '').trim();
    const regNo = String(getCell(row, 'regNo', 'L') || '').trim();
    const rawBio = normalizeExcelDigits(getCell(row, 'bioId', 'M') || '');
    const bioId = rawBio.replace(/\D/g, '');

    if (!className && !studentName && !phone && !guardianName && rawRoll === '') {
      return;
    }

    const warnings: string[] = [];
    if (!className) warnings.push('শ্রেণি অনুপস্থিত');
    if (!studentName) warnings.push('শিক্ষার্থীর নাম অনুপস্থিত');
    if (!phone) warnings.push('মোবাইল নম্বর অনুপস্থিত');

    let isDuplicateInFile = false;
    const normPhone = normalizePhoneForCompare(phone);
    if (className && studentName) {
      const rollKey = roll !== null ? `${className.toLowerCase()}|${roll}` : '';
      const namePhoneKey = normPhone ? `${className.toLowerCase()}|${studentName.toLowerCase()}|${normPhone}` : '';
      if ((rollKey && seenRollKeys.has(rollKey)) || (namePhoneKey && seenNamePhoneKeys.has(namePhoneKey))) {
        isDuplicateInFile = true;
        duplicateInFileCount += 1;
        warnings.push('একই ফাইলে ডুপ্লিকেট তথ্য');
      } else {
        if (rollKey) seenRollKeys.add(rollKey);
        if (namePhoneKey) seenNamePhoneKeys.add(namePhoneKey);
      }
    }

    const isValid = Boolean(className && studentName && phone);
    if (isValid) {
      classSet.add(className);
    }

    parsedRows.push({
      rowNumber,
      className,
      roll,
      studentName,
      guardianName,
      fatherName,
      motherName,
      phone,
      phone2,
      section,
      admissionNumber,
      address,
      dob,
      nameEn,
      regNo,
      bioId,
      isValid,
      warnings,
      isDuplicateInFile,
    });
  });

  if (parsedRows.length === 0) {
    throw new Error('ফাইলে কোনো বৈধ ডাটা সারি পাওয়া যায়নি');
  }

  return {
    rows: parsedRows,
    validRows: parsedRows.filter((r) => r.isValid),
    invalidRows: parsedRows.filter((r) => !r.isValid),
    uniqueClasses: Array.from(classSet),
    hasHeaderRow,
    detectedColumns: Object.keys(colMap),
    duplicateInFileCount,
  };
}

export async function downloadSampleStudentExcel(institutionName?: string): Promise<void> {
  const sampleData = [
    {
      'Class': 'Class 1',
      'Roll': 1,
      'Student Name': 'Abdur Rahman',
      'Guardian Name': 'Abdullah',
      'Phone 1': '01700000000',
      'Phone 2': '',
      'Section': 'Section A',
      'Admission ID': '12345',
      'Address': 'Dhaka, Bangladesh',
      'Date of birth': '2012-01-15',
      'English Name': 'Abdur Rahman',
      'Registration No': 'REG-001',
      'Biometric ID': 101,
    },
    {
      'Class': 'নাজেরা',
      'Roll': 2,
      'Student Name': 'মুহাম্মদ ইউসুফ',
      'Guardian Name': 'মাওলানা ইব্রাহীম',
      'Phone 1': '01800000000',
      'Phone 2': '',
      'Section': 'ক শাখা',
      'Admission ID': '12346',
      'Address': 'চট্টগ্রাম, বাংলাদেশ',
      'Date of birth': '2013-05-10',
      'English Name': 'Muhammad Yusuf',
      'Registration No': 'REG-002',
      'Biometric ID': 102,
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sample');
  const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const blob = new Blob([excelBuffer], { type: mimeType });
  const prefix = institutionName ? `${institutionName.replace(/\s+/g, '_')}_` : '';
  await downloadBlob(blob, `${prefix}student_sample_template.xlsx`, mimeType);
}

export async function exportStudentRowsToExcel(
  rows: Record<string, any>[],
  institutionName: string,
  yearLabel?: string
): Promise<void> {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Students');
  const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const blob = new Blob([excelBuffer], { type: mimeType });
  const safeInst = (institutionName || 'institution').replace(/[^\w\u0980-\u09FF-]+/g, '_');
  const safeYear = yearLabel ? `_${yearLabel.replace(/[^\w\u0980-\u09FF-]+/g, '_')}` : '';
  await downloadBlob(blob, `${safeInst}${safeYear}_students.xlsx`, mimeType);
}
