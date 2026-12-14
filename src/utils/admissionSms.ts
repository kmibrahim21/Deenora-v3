import { supabase, smsApi } from 'supabase';
import { Institution, Student } from 'types';
import { parseConfigJsonObject } from 'utils/autoRegHelper';

const BENGALI_TO_ENGLISH_DIGITS: Record<string, string> = {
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

const toAsciiDigits = (val?: string | number | null): string =>
  String(val ?? '').replace(/[০-৯]/g, (ch) => BENGALI_TO_ENGLISH_DIGITS[ch] || ch);

export const normalizeAdmissionPhone = (raw?: string | number | null): string => {
  const digits = toAsciiDigits(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 13 && digits.startsWith('880')) {
    return `0${digits.slice(3)}`;
  }
  if (digits.length === 10 && digits.startsWith('1')) {
    return `0${digits}`;
  }
  return digits;
};

export interface SendAutoAdmissionSmsParams {
  madrasah: Institution | null | undefined;
  student: Partial<Student>;
  studentName: string;
  phone?: string | null;
  className?: string | null;
  roll?: string | number | null;
  registrationNumber?: string | null;
  guardianName?: string | null;
  liveConfig?: Record<string, any> | null;
}

export interface AutoAdmissionSmsResult {
  sent: boolean;
  reason?: 'missing_context' | 'offline' | 'invalid_phone' | 'disabled' | 'error';
  error?: string;
}

/**
 * Sends the automatic Admission Confirmation SMS when `admission_sms_enabled`
 * is active for the institution. Always non-throwing so admission flow is never blocked.
 */
export const sendAutoAdmissionSms = async ({
  madrasah,
  student,
  studentName,
  phone,
  className,
  roll,
  registrationNumber,
  guardianName,
  liveConfig,
}: SendAutoAdmissionSmsParams): Promise<AutoAdmissionSmsResult> => {
  try {
    if (!madrasah?.id) {
      return { sent: false, reason: 'missing_context' };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { sent: false, reason: 'offline' };
    }

    const cleanPhone = normalizeAdmissionPhone(phone ?? student.guardian_phone);
    if (cleanPhone.length < 10) {
      return { sent: false, reason: 'invalid_phone' };
    }

    let effectiveConfig: Record<string, any> =
      liveConfig ?? parseConfigJsonObject(madrasah.config_json);

    if (!liveConfig) {
      try {
        const { data: freshInst } = await supabase
          .from('institutions')
          .select('config_json')
          .eq('id', madrasah.id)
          .maybeSingle();
        if (freshInst?.config_json) {
          effectiveConfig = parseConfigJsonObject(freshInst.config_json);
        }
      } catch (cfgErr) {
        console.warn('Could not fetch fresh institution config for admission SMS:', cfgErr);
      }
    }

    const isEnabled = Boolean(
      effectiveConfig?.admission_sms_enabled ??
        effectiveConfig?.features?.admission_sms_enabled
    );
    if (!isEnabled) {
      return { sent: false, reason: 'disabled' };
    }

    const cleanStudentName = (studentName || student.student_name || '').trim();
    const cleanClassName = (className || (student as any)?.classes?.class_name || '').trim();
    const cleanRoll =
      roll !== undefined && roll !== null && String(roll).trim() !== ''
        ? toAsciiDigits(roll).trim()
        : student.roll !== undefined && student.roll !== null && String(student.roll).trim() !== ''
        ? toAsciiDigits(student.roll).trim()
        : '';
    const cleanRegNo = (registrationNumber ?? student.registration_number ?? '').trim();
    const cleanGuardianName = (guardianName ?? student.guardian_name ?? '').trim();

    const customTemplate = String(
      effectiveConfig?.features?.sms_templates?.admission ||
        effectiveConfig?.sms_templates?.admission ||
        ''
    ).trim();

    let smsMessage = '';
    if (customTemplate) {
      smsMessage = customTemplate
        .replace(/\{student_name\}/gi, cleanStudentName)
        .replace(/\{name\}/gi, cleanStudentName)
        .replace(/\{class_name\}/gi, cleanClassName)
        .replace(/\{class\}/gi, cleanClassName)
        .replace(/\{roll\}/gi, cleanRoll)
        .replace(/\{registration_number\}/gi, cleanRegNo)
        .replace(/\{reg_no\}/gi, cleanRegNo)
        .replace(/\{institution_name\}/gi, madrasah.name || '')
        .replace(/\{guardian_name\}/gi, cleanGuardianName)
        .replace(/\{phone\}/gi, cleanPhone)
        .trim();
    }

    if (!smsMessage) {
      const detailParts: string[] = [];
      if (cleanClassName) detailParts.push(cleanClassName);
      if (cleanRoll) detailParts.push(`রোল: ${cleanRoll}`);
      if (cleanRegNo) detailParts.push(`রেজি: ${cleanRegNo}`);
      const detailsSegment = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';
      smsMessage = `${madrasah.name}\nঅভিনন্দন! ${cleanStudentName}${detailsSegment} এর ভর্তি সফলভাবে সম্পন্ন হয়েছে।`;
    }

    const smsStudent: Student = {
      ...(student as Student),
      id: student.id || '00000000-0000-0000-0000-000000000000',
      institution_id: madrasah.id,
      student_name: cleanStudentName,
      guardian_phone: cleanPhone,
    };

    await smsApi.sendBulk(madrasah.id, [smsStudent], smsMessage);
    return { sent: true };
  } catch (err: any) {
    console.warn('Auto admission SMS skipped:', err);
    return { sent: false, reason: 'error', error: err?.message || 'SMS sending failed' };
  }
};
