
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Save, User as UserIcon, Phone, List, Hash, Loader2, ChevronDown, Camera, X, Check, UserCheck, AlertCircle, BookOpen, Calendar, Home, Image as ImageIcon, Trash2, Sparkles, Banknote, Clock } from 'lucide-react';
import { supabase, offlineApi } from 'supabase';
import { OfflineService } from 'services/OfflineService';
import { CacheService } from 'services/cacheService';
import { requestManager } from 'services/RequestManager';
import { Student, Class, Language, Institution, HostelResidentialType } from 'types';
import { t } from 'translations';
import { sortMadrasahClasses } from 'pages/Classes';
import { extractStudentExtraFields, packStudentNotesWithExtra } from 'utils/studentExtraFields';
import { normalizeHostelResidentialType } from 'utils/hostelFeeHelper';
import { fetchNextAutoRegNumberForInstitution, parseConfigJsonObject } from 'utils/autoRegHelper';
import { sendAutoAdmissionSms } from 'utils/admissionSms';
import { DobPicker } from '../components/common/DobPicker';
import { LiveCameraCaptureModal } from '../components/common/LiveCameraCaptureModal';
import { checkStudentLimit } from '../utils/studentLimitChecker';
import {
  COACHING_DURATION_PRESETS,
  addMonthsToIsoDate,
  fetchStudentExtraBatchIds,
  formatMoney,
  getTodayIsoDate,
  isCoachingInstitution,
  parseNumericInput,
  toBengaliDigits,
} from '../utils/coachingHelper';

const compressStudentPhotoBlob = (file: File, maxWidth = 450, maxHeight = 450): Promise<{ blob: Blob; contentType: string; ext: string }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not get 2D context'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (webpBlob) => {
            if (webpBlob) {
              resolve({ blob: webpBlob, contentType: 'image/webp', ext: 'webp' });
            } else {
              canvas.toBlob(
                (jpegBlob) => {
                  if (jpegBlob) {
                    resolve({ blob: jpegBlob, contentType: 'image/jpeg', ext: 'jpg' });
                  } else {
                    reject(new Error('Canvas compression failed'));
                  }
                },
                'image/jpeg',
                0.82
              );
            }
          },
          'image/webp',
          0.72
        );
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

const residentialTypeToNoteLabel = (type: HostelResidentialType): string => {
  if (type === 'residential') return 'আবাসিক (Residential)';
  if (type === 'day_care') return 'ডে-কেয়ার (Day-Care)';
  return 'অনাবাসিক (Non-Residential)';
};

interface StudentFormProps {
  student?: Student | null;
  madrasah: Institution | null;
  defaultClassId?: string;
  isEditing: boolean;
  onSuccess: (student?: Student) => void;
  onCancel: () => void;
  lang: Language;
  title?: string;
  activeYear?: any;
  isViewingArchivedYear?: boolean;
  viewedAcademicYear?: any;
  realActiveAcademicYear?: any;
  onReturnToActiveYear?: () => void;
}

const StudentForm: React.FC<StudentFormProps> = ({
  student,
  madrasah,
  defaultClassId,
  isEditing,
  onSuccess,
  onCancel,
  lang,
  title,
  activeYear,
  isViewingArchivedYear = false,
  viewedAcademicYear,
  realActiveAcademicYear,
  onReturnToActiveYear
}) => {
  const initialExtra = extractStudentExtraFields(student);
  const [confirmArchivedAdmission, setConfirmArchivedAdmission] = useState(false);
  useEffect(() => {
    setConfirmArchivedAdmission(false);
  }, [isViewingArchivedYear, viewedAcademicYear?.id]);

  // Detect if editing a student who has already been promoted to the active academic year
  // while viewing an archived year so we NEVER overwrite their active-year class/roll/year.
  const [promotedActiveEnrollment, setPromotedActiveEnrollment] = useState<{
    class_id: string;
    roll: number | null;
    academic_year_id: string;
    sub_class_id?: string | null;
    section?: string | null;
  } | null>(() => {
    if (
      isEditing &&
      isViewingArchivedYear &&
      realActiveAcademicYear?.id &&
      student?.academic_year_id === realActiveAcademicYear.id
    ) {
      return {
        class_id: student.class_id,
        roll: student.roll ?? null,
        academic_year_id: student.academic_year_id,
        sub_class_id: student.sub_class_id ?? null,
        section: student.section ?? null,
      };
    }
    return null;
  });

  useEffect(() => {
    let cancelled = false;
    if (!isEditing || !isViewingArchivedYear || !student?.id || !realActiveAcademicYear?.id) {
      setPromotedActiveEnrollment(null);
      return;
    }

    if (student.academic_year_id === realActiveAcademicYear.id) {
      setPromotedActiveEnrollment({
        class_id: student.class_id,
        roll: student.roll ?? null,
        academic_year_id: student.academic_year_id,
        sub_class_id: student.sub_class_id ?? null,
        section: student.section ?? null,
      });
    }

    if (navigator.onLine) {
      (async () => {
        try {
          const { data: liveRow } = await supabase
            .from('students')
            .select('academic_year_id, class_id, roll, sub_class_id, section')
            .eq('id', student.id)
            .maybeSingle();
          if (cancelled || !liveRow) return;
          if (liveRow.academic_year_id === realActiveAcademicYear.id) {
            setPromotedActiveEnrollment({
              class_id: liveRow.class_id,
              roll: liveRow.roll ?? null,
              academic_year_id: liveRow.academic_year_id,
              sub_class_id: liveRow.sub_class_id ?? null,
              section: liveRow.section ?? null,
            });
          } else {
            setPromotedActiveEnrollment(null);
          }
        } catch {
          // Keep initial detection if offline/network error
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [isEditing, isViewingArchivedYear, student?.id, student?.academic_year_id, realActiveAcademicYear?.id]);

  const [name, setName] = useState(student?.student_name || '');
  const [nameEn, setNameEn] = useState(student?.name_en || '');
  const [registrationNumber, setRegistrationNumber] = useState(student?.registration_number || '');
  const [biometricId, setBiometricId] = useState(student?.biometric_id || initialExtra?.biometric_id || '');
  const [guardianName, setGuardianName] = useState(student?.guardian_name || '');
  const [motherName, setMotherName] = useState(student?.mother_name || '');
  const [section, setSection] = useState(student?.section || '');
  const [roll, setRoll] = useState(student?.roll?.toString() || '');
  const [dob, setDob] = useState(student?.date_of_birth || '');
  const [bloodGroup, setBloodGroup] = useState(student?.blood_group || '');
  const [phone, setPhone] = useState(student?.guardian_phone || '');
  const [phone2, setPhone2] = useState(student?.guardian_phone_2 || '');
  const [address, setAddress] = useState(student?.address || '');
  const [classId, setClassId] = useState(student?.class_id || defaultClassId || '');
  const [subClassId, setSubClassId] = useState<string>(student?.sub_class_id || '');
  const [extraBatchIds, setExtraBatchIds] = useState<string[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [academicYears, setAcademicYears] = useState<any[]>([]);
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState<string>(student?.academic_year_id || activeYear?.id || '');
  const [loading, setLoading] = useState(false);
  const [showClassModal, setShowClassModal] = useState(false);

  // Additional Admission Form fields
  const [gender, setGender] = useState(initialExtra.gender || '');
  const [nationality, setNationality] = useState(initialExtra.nationality || '');
  const [religion, setReligion] = useState(initialExtra.religion || '');
  const [fatherName, setFatherName] = useState((student as any)?.father_name || initialExtra.father_name || '');
  const [fatherOccupation, setFatherOccupation] = useState(initialExtra.father_occupation || '');
  const [motherOccupation, setMotherOccupation] = useState(initialExtra.mother_occupation || '');
  const [guardianRelation, setGuardianRelation] = useState(initialExtra.guardian_relation || '');
  const [permanentAddress, setPermanentAddress] = useState(initialExtra.permanent_address || '');
  const [previousInstitution, setPreviousInstitution] = useState(initialExtra.previous_institution || '');
  const [previousClass, setPreviousClass] = useState(initialExtra.previous_class || '');
  const [residentialType, setResidentialType] = useState<HostelResidentialType>(() =>
    normalizeHostelResidentialType(initialExtra.residential_status)
  );

  const [hasManualBioId, setHasManualBioId] = useState(Boolean(student?.biometric_id || initialExtra?.biometric_id));
  const [hasManualRegNo, setHasManualRegNo] = useState(Boolean(student?.registration_number));
  const [isAutoRegAssigned, setIsAutoRegAssigned] = useState(false);
  const [autoRegLoading, setAutoRegLoading] = useState(false);
  const [autoRegEnabled, setAutoRegEnabled] = useState<boolean>(() =>
    Boolean(parseConfigJsonObject(madrasah?.config_json)?.auto_reg_config?.enabled)
  );
  const liveConfigRef = useRef<Record<string, any>>(parseConfigJsonObject(madrasah?.config_json));

  // Student Photo (Gallery + Live Camera) states
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>(student?.photo_url || '');
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState<boolean>(false);
  const [showPhotoSourceMenu, setShowPhotoSourceMenu] = useState<boolean>(false);
  const [showLiveCameraModal, setShowLiveCameraModal] = useState<boolean>(false);
  const [cameraToast, setCameraToast] = useState<string>('');
  const galleryPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackCameraInputRef = useRef<HTMLInputElement | null>(null);

  const [errorModal, setErrorModal] = useState<{show: boolean, message: string}>({show: false, message: ''});

  const isDark = madrasah?.theme === 'dark';
  const isCoaching = isCoachingInstitution(madrasah);
  const isHostelEnabled = Boolean((madrasah?.config_json as any)?.modules?.hostel_management);

  // Coaching Center Phase 1 states (only used & saved when institution_type === 'choching')
  const [admissionDate, setAdmissionDate] = useState<string>(
    student?.admission_date || (!isEditing ? getTodayIsoDate() : '')
  );
  const [billingMode, setBillingMode] = useState<'monthly' | 'course_package'>(
    student?.billing_mode === 'course_package' ? 'course_package' : 'monthly'
  );
  const [courseEndDate, setCourseEndDate] = useState<string>(student?.course_end_date || '');
  const [selectedDurationMonths, setSelectedDurationMonths] = useState<number | null>(null);
  const [courseFeeTotal, setCourseFeeTotal] = useState<string>(
    student?.course_fee_total != null ? String(student.course_fee_total) : ''
  );
  const [courseFeePaid, setCourseFeePaid] = useState<string>(
    student?.course_fee_paid != null ? String(student.course_fee_paid) : ''
  );
  const [nextDueDate, setNextDueDate] = useState<string>(
    student?.next_due_date || (!isEditing ? addMonthsToIsoDate(getTodayIsoDate(), 1) : '')
  );
  const [syncInitialPaymentToLedger, setSyncInitialPaymentToLedger] = useState<boolean>(true);
  const lastPrefilledClassIdRef = useRef<string>('');
  const manualCourseEndRef = useRef<boolean>(Boolean(student?.course_end_date));
  const manualCourseFeeRef = useRef<boolean>(Boolean(student?.course_fee_total != null));
  const manualNextDueRef = useRef<boolean>(Boolean(student?.next_due_date));

  // Auto-fill course duration/expiry & default course fee from selected batch for new coaching students
  useEffect(() => {
    if (!isCoaching || isEditing || !classId || classes.length === 0) return;
    if (lastPrefilledClassIdRef.current === classId) return;
    const cls = classes.find((c) => c.id === classId);
    if (!cls) return;
    lastPrefilledClassIdRef.current = classId;

    if (cls.course_duration_months && cls.course_duration_months > 0 && !manualCourseEndRef.current) {
      const base = admissionDate || getTodayIsoDate();
      setSelectedDurationMonths(cls.course_duration_months);
      setCourseEndDate(addMonthsToIsoDate(base, cls.course_duration_months));
    }
    if (cls.default_course_fee != null && Number(cls.default_course_fee) > 0 && !manualCourseFeeRef.current) {
      setCourseFeeTotal(String(cls.default_course_fee));
    }
  }, [isCoaching, isEditing, classId, classes, admissionDate]);

  // Keep monthly next due date auto-suggested when admissionDate changes for new coaching students
  const handleAdmissionDateChange = (newDate: string) => {
    setAdmissionDate(newDate);
    if (!isEditing && newDate) {
      if (selectedDurationMonths && !manualCourseEndRef.current) {
        setCourseEndDate(addMonthsToIsoDate(newDate, selectedDurationMonths));
      }
      if (billingMode === 'monthly' && !manualNextDueRef.current) {
        setNextDueDate(addMonthsToIsoDate(newDate, 1));
      }
    }
  };

  const handleApplyDurationPreset = (months: number) => {
    setSelectedDurationMonths(months);
    manualCourseEndRef.current = false;
    const base = admissionDate || getTodayIsoDate();
    if (!admissionDate) setAdmissionDate(base);
    setCourseEndDate(addMonthsToIsoDate(base, months));
  };

  const handleBiometricIdChange = (val: string) => {
    setHasManualBioId(true);
    const bnToEn: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    const numericOnly = val.replace(/[০-৯]/g, m => bnToEn[m]).replace(/\D/g, '');
    setBiometricId(numericOnly);
  };

  const autoGenerateNumericBioId = async (targetClassId?: string, targetRoll?: string) => {
    if (!madrasah?.id) return '';
    try {
      const cId = targetClassId || classId;
      const rStr = targetRoll !== undefined ? targetRoll : roll;
      const bnToEn: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
      const cleanRollStr = rStr.replace(/[০-৯]/g, m => bnToEn[m]).replace(/\D/g, '');
      const rollNum = parseInt(cleanRollStr, 10);

      // Fetch existing biometric IDs in this institution to guarantee uniqueness
      const { data: stList } = await supabase
        .from('students')
        .select('id, biometric_id, notes')
        .eq('institution_id', madrasah.id);

      const existingSet = new Set<string>();
      let maxNum = 100;
      (stList || []).forEach((st: any) => {
        if (student && st.id === student.id) return;
        const extra = extractStudentExtraFields(st);
        const bId = (st.biometric_id || extra?.biometric_id || '').toString().trim();
        if (bId && /^\d+$/.test(bId)) {
          existingSet.add(bId);
          const n = parseInt(bId, 10);
          if (!isNaN(n) && n > maxNum && n < 65000) {
            maxNum = n;
          }
        }
      });

      // Class serial (1-based index in classes list)
      let classSerial = 1;
      const cIdx = classes.findIndex(c => c.id === cId);
      if (cIdx !== -1) {
        classSerial = cIdx + 1;
      }

      // Formula: ClassSerial + Roll padded to 2+ digits (e.g. Class 1 Roll 5 -> 105, Class 2 Roll 12 -> 212)
      if (!isNaN(rollNum) && rollNum > 0) {
        const paddedRoll = rollNum < 10 ? `0${rollNum}` : `${rollNum}`;
        const candidate = `${classSerial}${paddedRoll}`;
        if (!existingSet.has(candidate)) {
          setBiometricId(candidate);
          return candidate;
        }
      }

      // Fallback: maxExistingNumericBioId + 1 (starting from 101)
      let nextNum = maxNum + 1;
      while (existingSet.has(nextNum.toString())) {
        nextNum++;
      }
      const generated = nextNum.toString();
      setBiometricId(generated);
      return generated;
    } catch (err) {
      console.error('Error auto-generating biometric ID:', err);
      return '';
    }
  };

  // Auto generate for new student when class and roll are filled if not manually entered
  useEffect(() => {
    if (!isEditing && !hasManualBioId && classId && roll && !biometricId) {
      autoGenerateNumericBioId(classId, roll);
    }
  }, [classId, roll, isEditing, classes.length]);

  useEffect(() => {
    fetchClasses();
    fetchAcademicYears();
  }, [madrasah?.id]);

  // Auto-assign next Registration Number for new students when auto_reg_config is enabled
  const autoRegReqIdRef = useRef(0);
  const loadNextAutoRegNumber = async (force = false, overrideClassId?: string) => {
    if (isEditing || !madrasah?.id) return;
    const reqId = ++autoRegReqIdRef.current;
    const targetClassId = overrideClassId !== undefined ? overrideClassId : classId;
    setAutoRegLoading(true);
    try {
      const result = await fetchNextAutoRegNumberForInstitution(
        madrasah.id,
        madrasah.config_json,
        targetClassId || undefined
      );
      if (reqId !== autoRegReqIdRef.current) return;
      liveConfigRef.current = result.liveConfig;
      const enabled = Boolean(result.autoRegConfig?.enabled);
      setAutoRegEnabled(enabled);
      if (enabled && result.nextRegNo && (force || !hasManualRegNo)) {
        setRegistrationNumber(result.nextRegNo);
        setIsAutoRegAssigned(true);
        if (force) setHasManualRegNo(false);
      }
    } catch (err) {
      console.warn('Auto registration lookup skipped:', err);
    } finally {
      if (reqId === autoRegReqIdRef.current) {
        setAutoRegLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!isEditing && madrasah?.id && !hasManualRegNo) {
      loadNextAutoRegNumber(false, classId);
    }
  }, [isEditing, madrasah?.id, classId]);

  // Revoke any created blob preview URL on unmount or when preview changes
  useEffect(() => {
    return () => {
      if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(photoPreviewUrl);
        } catch {
          // Ignore
        }
      }
    };
  }, [photoPreviewUrl]);

  useEffect(() => {
    if (!cameraToast) return;
    const timer = setTimeout(() => setCameraToast(''), 4000);
    return () => clearTimeout(timer);
  }, [cameraToast]);

  const handlePhotoFileChosen = (file: File | null | undefined, customPreviewUrl?: string) => {
    if (!file) return;
    const nextUrl = customPreviewUrl || URL.createObjectURL(file);
    setPendingPhotoFile(file);
    setPhotoRemoved(false);
    setPhotoPreviewUrl(nextUrl);
    setShowPhotoSourceMenu(false);
  };

  const handleGalleryInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handlePhotoFileChosen(file);
    }
    e.target.value = '';
  };

  const handleRemovePhotoSelection = () => {
    setPendingPhotoFile(null);
    setPhotoPreviewUrl('');
    setPhotoRemoved(true);
    setShowPhotoSourceMenu(false);
  };

  // Ensure Sub-Class is never identical to Main Class
  useEffect(() => {
    if (classId && subClassId && classId === subClassId) {
      setSubClassId('');
    }
  }, [classId, subClassId]);

  useEffect(() => {
    let active = true;
    if (isCoaching && isEditing && student?.id && madrasah?.id && navigator.onLine) {
      fetchStudentExtraBatchIds(madrasah.id, student.id).then((ids) => {
        if (active) {
          setExtraBatchIds(ids.filter((id) => id !== (student.class_id || classId)));
        }
      });
    } else if (!isEditing) {
      setExtraBatchIds([]);
    }
    return () => { active = false; };
  }, [isCoaching, isEditing, student?.id, student?.class_id, madrasah?.id]);

  // Hydrate residential status from active hostel allocation when editing (keeps StudentForm synced with HostelManagement)
  useEffect(() => {
    let active = true;
    if (!isEditing || !student?.id || !madrasah?.id || !isHostelEnabled || !navigator.onLine) return;
    (async () => {
      try {
        const { data } = await supabase
          .from('hostel_allocations')
          .select('residential_type')
          .eq('institution_id', madrasah.id)
          .eq('student_id', student.id)
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (active && data?.residential_type) {
          setResidentialType(normalizeHostelResidentialType(data.residential_type));
        }
      } catch {
        // Ignore gracefully if hostel tables are not set up yet
      }
    })();
    return () => { active = false; };
  }, [isEditing, student?.id, madrasah?.id, isHostelEnabled]);

  const fetchAcademicYears = async () => {
    if (!madrasah?.id) return;
    try {
      const { data } = await requestManager.cachedFetch(
        'academic_years',
        (q) => q.select('*').eq('institution_id', madrasah.id).order('start_date', { ascending: false }),
        `academic_years:${madrasah.id}`,
        30 * 60 * 1000 // 30 mins
      );
      if (data && data.length > 0) {
        setAcademicYears(data);
        if (!selectedAcademicYearId) {
          const active = data.find((y: any) => y.status === 'active') || data[0];
          setSelectedAcademicYearId(active.id);
        }
      }
    } catch (e) {
      console.error('Failed to fetch academic years in StudentForm:', e);
    }
  };

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    const cacheKey = `classes_${madrasah.id}`;
    const cached = offlineApi.getCache(cacheKey);
    if (cached) setClasses(sortMadrasahClasses(cached));

    try {
      const { data } = await requestManager.cachedFetch(
        'classes',
        (q) => q.select('*').eq('institution_id', madrasah.id),
        `classes:${madrasah.id}`,
        30 * 60 * 1000 // 30 mins
      );
      
      if (data) {
        const sorted = sortMadrasahClasses(data);
        setClasses(sorted);
        offlineApi.setCache(cacheKey, sorted);
      }
    } catch (e) {
      console.error('Failed to fetch classes in StudentForm:', e);
    }
  };


  const getSelectedClassName = () => {
    const cls = classes.find(c => c.id === classId);
    return cls ? cls.class_name : t('class_choose', lang, madrasah?.institution_type);
  };

  const isGuardedArchivedAdmission =
    !isEditing &&
    isViewingArchivedYear &&
    (!realActiveAcademicYear?.id || selectedAcademicYearId !== realActiveAcademicYear.id);

  const isEditingPromotedStudent = Boolean(
    isEditing && isViewingArchivedYear && promotedActiveEnrollment
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGuardedArchivedAdmission && !confirmArchivedAdmission) {
      const viewedName = viewedAcademicYear?.year_name || activeYear?.year_name || '';
      const activeName = realActiveAcademicYear?.year_name || (lang === 'bn' ? 'বর্তমান শিক্ষাবর্ষ' : 'active year');
      setErrorModal({
        show: true,
        message:
          lang === 'bn'
            ? `আপনি পুরনো শিক্ষাবর্ষ (${viewedName}) দেখছেন। নতুন শিক্ষার্থী ভর্তি করতে বর্তমান শিক্ষাবর্ষ (${activeName})-এ ফিরে যান, অথবা উপরের সতর্কবার্তায় নিশ্চিতকরণ বক্সে টিক দিন।`
            : `You are viewing archived year (${viewedName}). Return to ${activeName} to admit a new student, or tick the confirmation checkbox above.`
      });
      return;
    }
    if (!name.trim() || !phone.trim() || !classId || !madrasah) {
      setErrorModal({ show: true, message: lang === 'bn' ? 'সব তথ্য পূরণ করুন' : 'Fill required fields' });
      return;
    }

    if (phone.length < 10 || phone.length > 15) {
      setErrorModal({ 
        show: true, 
        message: t('invalid_phone', lang, madrasah?.institution_type)
      });
      return;
    }

    setLoading(true);
    try {
      if (!isEditing && navigator.onLine && madrasah?.id) {
        const limitCheck = await checkStudentLimit(madrasah.id, madrasah.config_json);
        if (limitCheck.isLimitReached) {
          setErrorModal({
            show: true,
            message: lang === 'bn'
              ? (limitCheck.isSharedBranchLimit
                  ? `দুঃখিত, মূল ও শাখা ক্যাম্পাস মিলিয়ে নির্ধারিত সর্বোচ্চ ${limitCheck.limit} জন শিক্ষার্থীর কোটা পূর্ণ হয়ে গেছে (বর্তমান মোট: ${limitCheck.currentCount} জন)। নতুন শিক্ষার্থী যোগ করতে লিমিট বৃদ্ধি করতে হবে।`
                  : `দুঃখিত, আপনার প্রতিষ্ঠানে সর্বোচ্চ ${limitCheck.limit} জন শিক্ষার্থী অ্যাড করার লিমিট রয়েছে। লিমিট বাড়াতে কর্তৃপক্ষের সাথে যোগাযোগ করুন।`)
              : (limitCheck.isSharedBranchLimit
                  ? `Total student capacity reached across all campuses! Limit is ${limitCheck.limit} (current: ${limitCheck.currentCount}).`
                  : `Limit reached! You can only add up to ${limitCheck.limit} students.`)
          });
          setLoading(false);
          return;
        }
      }

      const studentFormParsedConfig = parseConfigJsonObject(madrasah.config_json);
      let activeYearId = activeYear?.id || studentFormParsedConfig?.active_academic_year_id;

      if (!activeYearId && madrasah?.id) {
        try {
          const { data: dbYear } = await supabase.from('academic_years').select('id').eq('institution_id', madrasah.id).eq('status', 'active').maybeSingle();
          if (dbYear?.id) activeYearId = dbYear.id;
        } catch (e) {
          console.warn('Could not fetch active year in StudentForm:', e);
        }
      }

      // If new student and registration number is left empty while auto_reg_config is enabled, compute sequentially before insert
      let finalRegNoToSave = registrationNumber.trim();
      let latestLiveConfig = liveConfigRef.current || studentFormParsedConfig;
      if (!isEditing && madrasah?.id) {
        if (!finalRegNoToSave && (autoRegEnabled || latestLiveConfig?.auto_reg_config?.enabled)) {
          try {
            const autoRes = await fetchNextAutoRegNumberForInstitution(
              madrasah.id,
              madrasah.config_json,
              classId || undefined
            );
            latestLiveConfig = autoRes.liveConfig;
            if (autoRes.autoRegConfig?.enabled && autoRes.nextRegNo) {
              finalRegNoToSave = autoRes.nextRegNo;
            }
          } catch {
            // Continue gracefully
          }
        } else if (navigator.onLine) {
          // Ensure we also have fresh config for admission_sms_enabled
          try {
            const { data: freshInst } = await supabase
              .from('institutions')
              .select('config_json')
              .eq('id', madrasah.id)
              .maybeSingle();
            if (freshInst?.config_json) {
              latestLiveConfig = parseConfigJsonObject(freshInst.config_json);
            }
          } catch {
            // Keep existing config
          }
        }
      }

      // Prefer user selected academic year, fallback to active year
      const targetAcademicYearId = selectedAcademicYearId || activeYearId;
      
      // Validate UUID format for academic_year_id
      const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      
      const bengaliToEnglish: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
      const englishRoll = roll ? roll.replace(/[০-৯]/g, match => bengaliToEnglish[match]) : '';

      const extraFields: any = {
        gender: (gender || '').trim() || null,
        nationality: (nationality || '').trim() || null,
        religion: (religion || '').trim() || null,
        father_name: (fatherName || '').trim() || null,
        father_occupation: (fatherOccupation || '').trim() || null,
        mother_occupation: (motherOccupation || '').trim() || null,
        guardian_relation: (guardianRelation || '').trim() || null,
        permanent_address: (permanentAddress || '').trim() || null,
        previous_institution: (previousInstitution || '').trim() || null,
        previous_class: (previousClass || '').trim() || null,
        biometric_id: biometricId.trim() || null
      };

      // Pack extra admission fields into notes as fallback so data is NEVER lost regardless of DB schema state
      const existingNotes = isEditing ? (student?.notes || '') : '';
      const residentialLabel = residentialTypeToNoteLabel(residentialType);
      const packedNotes = packStudentNotesWithExtra(existingNotes, {
        ...initialExtra,
        ...extraFields,
        residential_status: residentialLabel,
      });

      const parsedCourseFeeTotal = parseNumericInput(courseFeeTotal);
      const parsedCourseFeePaid = parseNumericInput(courseFeePaid);
      const coachingPayload = isCoaching
        ? {
            admission_date: admissionDate || null,
            course_end_date: courseEndDate || null,
            billing_mode: billingMode,
            course_fee_total: billingMode === 'course_package' ? (parsedCourseFeeTotal ?? 0) : null,
            course_fee_paid: billingMode === 'course_package' ? (parsedCourseFeePaid ?? 0) : null,
            next_due_date: nextDueDate || null,
          }
        : {};

      // Re-verify live active enrollment right before saving if editing from an archived year view
      // so fast clicks before the mount check completes can NEVER overwrite active-year class/roll/year.
      let effectivePromotedEnrollment = isEditingPromotedStudent ? promotedActiveEnrollment : null;
      if (
        !effectivePromotedEnrollment &&
        isEditing &&
        isViewingArchivedYear &&
        student?.id &&
        realActiveAcademicYear?.id &&
        navigator.onLine
      ) {
        try {
          const { data: liveRow } = await supabase
            .from('students')
            .select('academic_year_id, class_id, roll, sub_class_id, section')
            .eq('id', student.id)
            .maybeSingle();
          if (liveRow && liveRow.academic_year_id === realActiveAcademicYear.id) {
            effectivePromotedEnrollment = {
              class_id: liveRow.class_id,
              roll: liveRow.roll ?? null,
              academic_year_id: liveRow.academic_year_id,
              sub_class_id: liveRow.sub_class_id ?? null,
              section: liveRow.section ?? null,
            };
          }
        } catch {
          // Proceed carefully with existing payload if lookup fails
        }
      }

      const payload: any = {
        student_name: name.trim(),
        name_en: nameEn.trim() || null,
        registration_number: finalRegNoToSave || null,
        biometric_id: biometricId.trim() || null,
        guardian_name: guardianName.trim() || fatherName.trim() || '',
        mother_name: motherName.trim() || null,
        roll: effectivePromotedEnrollment
          ? effectivePromotedEnrollment.roll
          : (englishRoll ? parseInt(englishRoll) : null),
        date_of_birth: dob || null,
        blood_group: bloodGroup || null,
        guardian_phone: phone.trim(),
        guardian_phone_2: phone2.trim() || null,
        address: address.trim() || null,
        class_id: effectivePromotedEnrollment ? effectivePromotedEnrollment.class_id : classId,
        ...((window as any)._hasSubClassId !== false
          ? {
              sub_class_id: effectivePromotedEnrollment
                ? (effectivePromotedEnrollment.sub_class_id ?? null)
                : ((subClassId && subClassId !== classId) ? subClassId : null),
            }
          : {}),
        section: effectivePromotedEnrollment
          ? (effectivePromotedEnrollment.section ?? null)
          : (section.trim() || null),
        institution_id: madrasah.id,
        academic_year_id: effectivePromotedEnrollment
          ? effectivePromotedEnrollment.academic_year_id
          : ((targetAcademicYearId && isValidUUID(targetAcademicYearId)) ? targetAcademicYearId : null),
        notes: packedNotes || null,
        ...extraFields,
        ...coachingPayload
      };

      let finalStudent: any = null;
      let currentPayload = { ...payload };
      const extraFieldKeys = [
        'sub_class_id', 'gender', 'nationality', 'religion', 'father_name', 'father_occupation',
        'mother_occupation', 'guardian_relation', 'permanent_address',
        'previous_institution', 'previous_class', 'biometric_id'
      ];

      // Pre-check (class_id, academic_year_id, roll) uniqueness for active students before writing
      if (!effectivePromotedEnrollment && navigator.onLine && classId && currentPayload.roll !== null && !Number.isNaN(currentPayload.roll)) {
        let rollCheckQuery = supabase
          .from('students')
          .select('id, student_name')
          .eq('institution_id', madrasah.id)
          .eq('class_id', classId)
          .eq('roll', currentPayload.roll)
          .limit(1);
        if ((window as any)._hasIsActive !== false) {
          rollCheckQuery = rollCheckQuery.eq('is_active', true);
        }
        if (currentPayload.academic_year_id) {
          rollCheckQuery = rollCheckQuery.eq('academic_year_id', currentPayload.academic_year_id);
        }
        if (isEditing && student?.id) {
          rollCheckQuery = rollCheckQuery.neq('id', student.id);
        }
        const { data: conflictingStudent } = await rollCheckQuery.maybeSingle();
        if (conflictingStudent) {
          setErrorModal({ show: true, message: t('duplicate_roll', lang, madrasah?.institution_type) });
          return;
        }
      }

      // Robust retry loop (handles missing columns or foreign key violations gracefully)
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          if (isEditing && student) {
            finalStudent = await OfflineService.safeUpdate('students', student.id, currentPayload);
          } else {
            finalStudent = await OfflineService.safeInsert('students', currentPayload);
          }
          break; // Successful save!
        } catch (innerErr: any) {
          console.error(`Save attempt ${attempt + 1} encountered error:`, innerErr);

          // If foreign key violation on academic_year_id, retry with null
          if (currentPayload.academic_year_id && (innerErr.message?.includes('foreign key constraint') || innerErr.code === '23503')) {
            currentPayload.academic_year_id = null;
            continue;
          }

          // If specific column does not exist in DB, strip the column and retry
          if (innerErr.code === 'PGRST204' || innerErr.message?.includes('does not exist') || innerErr.message?.includes('column')) {
            if (innerErr.message?.includes('sub_class_id')) {
              (window as any)._hasSubClassId = false;
            }
            const missingColumn = innerErr.message?.match(/column "(.*?)"/)?.[1];
            if (missingColumn && currentPayload.hasOwnProperty(missingColumn)) {
              delete currentPayload[missingColumn];
            } else {
              // Strip all extra column keys at once if single key not identified
              extraFieldKeys.forEach(k => delete currentPayload[k]);
            }
            continue;
          }

          // Other unexpected error, rethrow
          throw innerErr;
        }
      }

      // Merge saved payload fields to ensure local state and caller receives 100% complete data
      const mergedStudent = Array.isArray(finalStudent) ? finalStudent[0] : (finalStudent || {});
      const enrichedStudent: Student = {
        ...(student || {}),
        ...payload,
        ...mergedStudent,
        ...extraFields,
        residential_status: residentialLabel,
        notes: packedNotes || mergedStudent.notes || null,
        id: mergedStudent.id || student?.id || payload.id || '',
      };

      // Upload or remove student photo if changed and online
      if (navigator.onLine && enrichedStudent.id && madrasah?.id) {
        if (pendingPhotoFile) {
          try {
            const { blob, contentType, ext } = await compressStudentPhotoBlob(pendingPhotoFile, 450, 450);
            const fileName = `student_photo_${enrichedStudent.id}_${Date.now()}.${ext}`;

            const oldPhotoUrl = student?.photo_url;
            if (oldPhotoUrl) {
              try {
                const urlWithoutQuery = oldPhotoUrl.split('?')[0];
                const marker = 'student_photos/';
                const markerIndex = urlWithoutQuery.indexOf(marker);
                if (markerIndex !== -1) {
                  await supabase.storage.from('madrasah-assets').remove([urlWithoutQuery.substring(markerIndex)]);
                }
              } catch {}
            }

            const { error: uploadErr } = await supabase.storage
              .from('madrasah-assets')
              .upload(`student_photos/${fileName}`, blob, {
                cacheControl: '2592000',
                contentType,
                upsert: true,
              });

            if (!uploadErr) {
              const { data: pubData } = supabase.storage
                .from('madrasah-assets')
                .getPublicUrl(`student_photos/${fileName}`);
              if (pubData?.publicUrl) {
                const { error: photoUpdateErr } = await supabase
                  .from('students')
                  .update({ photo_url: pubData.publicUrl })
                  .eq('id', enrichedStudent.id);
                if (!photoUpdateErr) {
                  enrichedStudent.photo_url = `${pubData.publicUrl}?t=${Date.now()}`;
                }
              }
            }
          } catch (photoErr) {
            console.warn('Student photo upload skipped:', photoErr);
          }
        } else if (photoRemoved && isEditing && student?.photo_url) {
          try {
            const { error: clearErr } = await supabase
              .from('students')
              .update({ photo_url: null })
              .eq('id', enrichedStudent.id);
            if (!clearErr) {
              const urlWithoutQuery = student.photo_url.split('?')[0];
              const marker = 'student_photos/';
              const markerIndex = urlWithoutQuery.indexOf(marker);
              if (markerIndex !== -1) {
                await supabase.storage.from('madrasah-assets').remove([urlWithoutQuery.substring(markerIndex)]).catch(() => {});
              }
              enrichedStudent.photo_url = undefined;
            }
          } catch (photoDelErr) {
            console.warn('Student photo removal skipped:', photoDelErr);
          }
        }
      }

      // Auto-sync Hostel Management allocation when hostel_management module is active
      if (isHostelEnabled && navigator.onLine && madrasah?.id && enrichedStudent.id) {
        try {
          const todayStr = new Date().toISOString().slice(0, 10);
          const nowIso = new Date().toISOString();
          const { data: activeAllocs, error: allocFetchErr } = await supabase
            .from('hostel_allocations')
            .select('id, room_id, seat_number, residential_type')
            .eq('institution_id', madrasah.id)
            .eq('student_id', enrichedStudent.id)
            .eq('status', 'active')
            .order('created_at', { ascending: false });

          if (!allocFetchErr) {
            const activeAlloc = (activeAllocs || [])[0] || null;
            if (residentialType === 'residential' || residentialType === 'day_care') {
              if (activeAlloc) {
                const keepRoom = residentialType === 'residential' && Boolean(activeAlloc.room_id);
                await supabase
                  .from('hostel_allocations')
                  .update({
                    residential_type: residentialType,
                    room_id: keepRoom ? activeAlloc.room_id : null,
                    seat_number: keepRoom ? activeAlloc.seat_number : null,
                    updated_at: nowIso,
                  })
                  .eq('id', activeAlloc.id)
                  .eq('institution_id', madrasah.id);
              } else {
                await supabase.from('hostel_allocations').insert({
                  institution_id: madrasah.id,
                  student_id: enrichedStudent.id,
                  room_id: null,
                  seat_number: null,
                  residential_type: residentialType,
                  fee_category: 'full_paid',
                  monthly_boarding_fee: 0,
                  status: 'active',
                  allocated_at: todayStr,
                });
              }
            } else if (activeAlloc) {
              await supabase
                .from('hostel_allocations')
                .update({
                  status: 'vacated',
                  vacated_at: todayStr,
                  updated_at: nowIso,
                })
                .eq('institution_id', madrasah.id)
                .eq('student_id', enrichedStudent.id)
                .eq('status', 'active');
            }
          }
        } catch (hostelSyncErr) {
          console.warn('Hostel allocation auto-sync skipped:', hostelSyncErr);
        }
      }

      // Sync coaching extra batches (multi-batch enrollment)
      if (isCoaching && navigator.onLine && madrasah?.id && enrichedStudent.id) {
        try {
          const cleanSelected = Array.from(new Set(extraBatchIds.filter((id) => id && id !== classId)));
          const existingIds = isEditing
            ? await fetchStudentExtraBatchIds(madrasah.id, enrichedStudent.id)
            : [];

          if (cleanSelected.length > 0) {
            const todayStr = getTodayIsoDate();
            const upsertRows = cleanSelected.map((batchId) => ({
              institution_id: madrasah.id,
              student_id: enrichedStudent.id,
              class_id: batchId,
              joined_date: todayStr,
              is_active: true,
            }));
            const { error: upsertErr } = await supabase
              .from('student_extra_batches')
              .upsert(upsertRows, { onConflict: 'student_id,class_id' });
            if (upsertErr) console.warn('Extra batch upsert warning:', upsertErr.message);
          }

          const toDeactivate = existingIds.filter((id) => !cleanSelected.includes(id));
          if (toDeactivate.length > 0) {
            await supabase
              .from('student_extra_batches')
              .update({ is_active: false })
              .eq('institution_id', madrasah.id)
              .eq('student_id', enrichedStudent.id)
              .in('class_id', toDeactivate);
          }

          // Invalidate caches for affected batches
          [...cleanSelected, ...toDeactivate].forEach((bid) => {
            if (bid) requestManager.invalidatePattern(bid);
          });
        } catch (extraBatchErr) {
          console.warn('Coaching extra batch sync skipped:', extraBatchErr);
        }
      }
      
      // Sync initial down payment into ledger for new coaching course_package students
      if (
        isCoaching &&
        !isEditing &&
        billingMode === 'course_package' &&
        syncInitialPaymentToLedger &&
        (parsedCourseFeePaid ?? 0) > 0 &&
        enrichedStudent.id &&
        madrasah?.id
      ) {
        try {
          const batchName = classes.find((c) => c.id === classId)?.class_name || '';
          const paidAmt = parsedCourseFeePaid ?? 0;
          await OfflineService.safeInsert('ledger', {
            institution_id: madrasah.id,
            type: 'income',
            category: 'Student Fee',
            amount: paidAmt,
            description: `ভর্তির সময় কোর্স ফি জমা - ${name.trim()}${batchName ? ` (${batchName})` : ''}${englishRoll ? ` | Roll: ${englishRoll}` : ''}`,
            transaction_date: admissionDate || getTodayIsoDate(),
            academic_year_id: (targetAcademicYearId && isValidUUID(targetAcademicYearId)) ? targetAcademicYearId : null,
          });
          requestManager.invalidatePattern(`ledger:${madrasah.id}`);
        } catch (ledgerErr) {
          console.warn('Initial coaching fee ledger sync skipped:', ledgerErr);
        }
      }

      // Cache Invalidation
      if (madrasah) {
        requestManager.invalidatePattern('fetch:students:');
        requestManager.invalidatePattern('v6_students:');
        requestManager.invalidatePattern('students');
        requestManager.invalidatePattern(`student_counts:${madrasah.id}`);
        if (classId) requestManager.invalidatePattern(classId);
        if (subClassId) requestManager.invalidatePattern(subClassId);
        if (student?.sub_class_id) requestManager.invalidatePattern(student.sub_class_id);
        requestManager.invalidatePattern(`stats:${madrasah.id}`);
        requestManager.invalidatePattern(`fees:${madrasah.id}`);
        requestManager.invalidatePattern(`ledger:${madrasah.id}`);
        requestManager.invalidatePattern(`dashboard_`);
        
        // Update IndexedDB Cache if online
        if (navigator.onLine) {
          const { data: updatedStudents } = await supabase
            .from('students')
            .select('*')
            .eq('institution_id', madrasah.id)
            .eq('class_id', classId);
          if (updatedStudents) {
            await CacheService.cacheData('students', madrasah.id, updatedStudents);
          }
        }
      }

      // Non-blocking Auto Admission SMS when creating a NEW student and admission_sms_enabled is active
      if (!isEditing && enrichedStudent.id && madrasah?.id) {
        const className = classes.find((c) => c.id === classId)?.class_name || '';
        const regNoVal = enrichedStudent.registration_number || finalRegNoToSave || '';
        void sendAutoAdmissionSms({
          madrasah,
          student: enrichedStudent,
          studentName: name.trim(),
          phone,
          className,
          roll: englishRoll || enrichedStudent.roll,
          registrationNumber: regNoVal,
          guardianName: (guardianName || fatherName || '').trim(),
          liveConfig: latestLiveConfig,
        });
      }
      
      onSuccess(enrichedStudent);
    } catch (err: any) { 
      let msg = err.message;
      if (err.code === '23505') {
        msg = t('duplicate_roll', lang, madrasah?.institution_type);
      } else if (err.code === 'PGRST204' || err.message?.includes('mother_name does not exist')) {
        msg = 'Database needs update! Please run the SQL migration in Supabase to add mother_name column.';
      }
      setErrorModal({ show: true, message: msg });
    } finally { setLoading(false); }
  };

  const handlePhoneChange = (val: string, setter: (v: string) => void) => {
    const numericValue = val.replace(/\D/g, '').slice(0, 15);
    setter(numericValue);
  };

  return (
    <div className="animate-in slide-in-from-bottom-6 duration-700 pb-24 space-y-8">
      {/* Enhanced Header */}
      <div className="relative overflow-hidden rounded-[2.5rem] p-6 bg-gradient-to-br from-[#2563EB] to-[#1E40AF] shadow-2xl border border-white/20">
        <div className="absolute top-0 right-0 p-4 opacity-10 rotate-12">
          <UserIcon size={100} strokeWidth={1} />
        </div>
        <div className="relative z-10 flex items-center gap-5">
          <button 
            onClick={onCancel} 
            className="w-10 h-10 bg-white/10 backdrop-blur-xl rounded-[1rem] flex items-center justify-center text-white active:scale-90 transition-all border border-white/20 shadow-lg shrink-0"
          >
            <ArrowLeft size={20} strokeWidth={3} />
          </button>
          <div>
            <h1 className="text-lg font-black text-white font-noto tracking-tight drop-shadow-sm">
              {title || (isEditing ? t('edit_student', lang, madrasah?.institution_type) : t('add_student', lang, madrasah?.institution_type))}
            </h1>
            <p className="text-white/60 text-[9px] font-bold uppercase tracking-[0.2em] mt-1">
              {isEditing ? 'Update existing record' : 'Register new student'}
            </p>
          </div>
        </div>
      </div>

      {isGuardedArchivedAdmission && (
        <div className={`p-4 sm:p-5 rounded-[2rem] border-2 space-y-3 ${isDark ? 'bg-amber-950/35 border-amber-500/40 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-950'}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${isDark ? 'bg-amber-500/20 text-amber-400' : 'bg-amber-100 text-amber-600'}`}>
                <AlertCircle size={20} />
              </div>
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-black font-noto leading-snug">
                  {lang === 'bn'
                    ? `আপনি পুরনো শিক্ষাবর্ষ (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}) দেখছেন। নতুন শিক্ষার্থী ভর্তি করতে বর্তমান শিক্ষাবর্ষ (${realActiveAcademicYear?.year_name || 'বর্তমান'})-এ ফিরে যান।`
                    : `You are viewing archived year (${viewedAcademicYear?.year_name || activeYear?.year_name || ''}). Return to ${realActiveAcademicYear?.year_name || 'the active year'} to admit a new student.`}
                </p>
                <p className={`text-[11px] font-bold font-noto ${isDark ? 'text-amber-300/80' : 'text-amber-800/80'}`}>
                  {lang === 'bn'
                    ? 'ভুলবশত পুরনো শিক্ষাবর্ষে নতুন শিক্ষার্থী যুক্ত হওয়া রোধ করতে এই সতর্কতা দেখানো হচ্ছে।'
                    : 'This safeguard prevents accidentally admitting new students into an archived academic year.'}
                </p>
              </div>
            </div>
            {onReturnToActiveYear && (
              <button
                type="button"
                onClick={() => {
                  if (realActiveAcademicYear?.id) {
                    setSelectedAcademicYearId(realActiveAcademicYear.id);
                  }
                  onReturnToActiveYear();
                }}
                className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl text-xs font-black font-noto shrink-0 shadow-sm active:scale-95 transition-all cursor-pointer"
              >
                {lang === 'bn'
                  ? `${realActiveAcademicYear?.year_name || 'বর্তমান শিক্ষাবর্ষ'}-এ ফিরে যান ↩️`
                  : `Return to ${realActiveAcademicYear?.year_name || 'Active Year'} ↩️`}
              </button>
            )}
          </div>
          <label className={`flex items-center gap-2.5 pt-2 border-t cursor-pointer select-none ${isDark ? 'border-amber-500/25' : 'border-amber-200'}`}>
            <input
              type="checkbox"
              checked={confirmArchivedAdmission}
              onChange={(e) => setConfirmArchivedAdmission(e.target.checked)}
              className="w-4 h-4 rounded accent-amber-600 cursor-pointer shrink-0"
            />
            <span className="text-xs font-bold font-noto">
              {lang === 'bn'
                ? `আমি নিশ্চিত যে পুরনো শিক্ষাবর্ষ (${viewedAcademicYear?.year_name || activeYear?.year_name || ''})-এ নতুন শিক্ষার্থী ভর্তি করতে চাই`
                : `I confirm I intentionally want to admit a student in archived year (${viewedAcademicYear?.year_name || activeYear?.year_name || ''})`}
            </span>
          </label>
        </div>
      )}

      {isEditingPromotedStudent && (
        <div className={`p-4 sm:p-5 rounded-[2rem] border-2 ${isDark ? 'bg-amber-950/35 border-amber-500/40 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-950'}`}>
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${isDark ? 'bg-amber-500/20 text-amber-400' : 'bg-amber-100 text-amber-600'}`}>
              <AlertCircle size={20} />
            </div>
            <div className="space-y-1">
              <p className="text-xs sm:text-sm font-black font-noto leading-snug">
                {lang === 'bn'
                  ? 'এই শিক্ষার্থী ইতিমধ্যেই বর্তমান শিক্ষাবর্ষে প্রমোট হয়েছে — ব্যক্তিগত তথ্য নিরাপদে আপডেট হবে, বর্তমান শিক্ষাবর্ষের ক্লাস/রোল অপরিবর্তিত থাকবে'
                  : 'This student has already been promoted to the active academic year — personal details will update safely, while their current active-year class, roll, and session remain unchanged.'}
              </p>
              <p className={`text-[11px] font-bold font-noto ${isDark ? 'text-amber-300/80' : 'text-amber-800/80'}`}>
                {lang === 'bn'
                  ? `নাম, পিতা/মাতার নাম, জন্মতারিখ, ঠিকানা, ফোন, ছবি ও অন্যান্য তথ্য পরিবর্তন করতে পারবেন। (${realActiveAcademicYear?.year_name || 'বর্তমান'} শিক্ষাবর্ষের ক্লাস ও রোল সুরক্ষিত থাকবে)`
                  : `You can safely edit name, parent details, DOB, address, phone, photo, and notes. Their ${realActiveAcademicYear?.year_name || 'active'} class and roll are locked for safety.`}
              </p>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Form Container */}
        <div className={`${isDark ? 'bg-slate-800 border-slate-700 shadow-none' : 'bg-white border-slate-100 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.08)]'} p-6 rounded-[2.5rem] border space-y-6`}>
          
          {/* Section: Basic Info */}
          <div className="space-y-5">
            <div className="flex items-center gap-3 px-2">
              <div className="w-1.5 h-5 bg-[#2563EB] rounded-full" />
              <h3 className={`text-[11px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E3A8A]'} uppercase tracking-widest`}>{lang === 'bn' ? 'প্রাথমিক তথ্য' : 'Basic Information'}</h3>
            </div>

            {/* Section: Student Photo (Gallery + Live Camera) */}
            <div className={`p-4 rounded-2xl border-2 flex flex-col sm:flex-row sm:items-center gap-4 ${isDark ? 'bg-slate-900/70 border-slate-700/80' : 'bg-slate-50/80 border-slate-100'}`}>
              <input
                ref={galleryPhotoInputRef}
                type="file"
                accept="image/*"
                onChange={handleGalleryInputChange}
                className="hidden"
              />
              <input
                ref={fallbackCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleGalleryInputChange}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => setShowPhotoSourceMenu((prev) => !prev)}
                className={`relative w-20 h-20 rounded-2xl border-2 flex items-center justify-center shrink-0 overflow-hidden transition-all active:scale-95 cursor-pointer self-center sm:self-auto ${
                  isDark ? 'bg-slate-800 border-slate-700 hover:border-blue-500 text-blue-400' : 'bg-white border-slate-200 hover:border-[#2563EB] text-[#2563EB]'
                }`}
                title={lang === 'bn' ? 'ছবি যোগ করুন' : 'Add Photo'}
              >
                {photoPreviewUrl ? (
                  <img src={photoPreviewUrl} alt={name || 'Student'} className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1">
                    <Camera size={22} />
                    <span className="text-[9px] font-black font-noto">
                      {lang === 'bn' ? 'ছবি যোগ' : 'Add Photo'}
                    </span>
                  </div>
                )}
              </button>

              <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                <div>
                  <p className={`text-xs font-black font-noto ${isDark ? 'text-white' : 'text-slate-800'}`}>
                    {lang === 'bn' ? 'শিক্ষার্থীর ছবি (ঐচ্ছিক)' : 'Student Photo (Optional)'}
                  </p>
                  <p className="text-[10px] font-bold text-slate-400 font-noto mt-0.5">
                    {lang === 'bn'
                      ? 'গ্যালারি থেকে বাছাই করুন অথবা সরাসরি লাইভ ক্যামেরা দিয়ে ছবি তুলুন।'
                      : 'Choose a photo from gallery or capture directly with live camera.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPhotoSourceMenu(false);
                      galleryPhotoInputRef.current?.click();
                    }}
                    className={`h-9 px-3.5 rounded-xl border text-xs font-black font-noto inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-blue-500'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-[#2563EB] shadow-xs'
                    }`}
                  >
                    <ImageIcon size={14} className="text-[#2563EB]" />
                    <span>{lang === 'bn' ? 'গ্যালারি থেকে নিন' : 'Choose from Gallery'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowPhotoSourceMenu(false);
                      setShowLiveCameraModal(true);
                    }}
                    className="h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-black font-noto inline-flex items-center gap-1.5 shadow-sm shadow-blue-600/20 transition-all active:scale-95 cursor-pointer"
                  >
                    <Camera size={14} />
                    <span>{lang === 'bn' ? 'লাইভ ক্যামেরা' : 'Live Camera'}</span>
                  </button>

                  {photoPreviewUrl && (
                    <button
                      type="button"
                      onClick={handleRemovePhotoSelection}
                      className={`h-9 px-3 rounded-xl border text-xs font-black font-noto inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer ${
                        isDark
                          ? 'bg-red-500/10 border-red-500/30 text-red-400 hover:bg-red-500/20'
                          : 'bg-red-50 border-red-200 text-red-600 hover:bg-red-100'
                      }`}
                    >
                      <Trash2 size={13} />
                      <span>{lang === 'bn' ? 'মুছুন' : 'Remove'}</span>
                    </button>
                  )}
                </div>

                {showPhotoSourceMenu && (
                  <p className="text-[10px] font-bold text-blue-500 font-noto">
                    {lang === 'bn' ? 'উপরের "গ্যালারি থেকে নিন" অথবা "লাইভ ক্যামেরা" বাটনে ক্লিক করুন।' : 'Click "Choose from Gallery" or "Live Camera" above.'}
                  </p>
                )}

                {cameraToast && (
                  <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 font-noto">
                    {cameraToast}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <UserIcon size={11} className="text-[#2563EB]" /> 
                  {t('student_name', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="text" 
                  required 
                  placeholder="Full Name"
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={name} 
                  onChange={(e) => setName(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <UserIcon size={11} className="text-[#2563EB]" /> 
                  {lang === 'bn' ? 'নাম (ইংরেজি - ঐচ্ছিক)' : 'Name (English - Optional)'}
                </label>
                <input 
                  type="text" 
                  placeholder="English Name (Optional)"
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={nameEn} 
                  onChange={(e) => setNameEn(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <UserCheck size={11} className="text-[#2563EB]" /> 
                  {lang === 'bn' ? 'পিতার নাম' : "Father's Name"}
                </label>
                <input 
                  type="text" 
                  placeholder={lang === 'bn' ? 'পিতার নাম' : "Father's Name"}
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={fatherName} 
                  onChange={(e) => setFatherName(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <UserCheck size={11} className="text-[#2563EB]" /> 
                  {lang === 'bn' ? 'মাতার নাম' : "Mother's Name"}
                </label>
                <input 
                  type="text" 
                  placeholder={lang === 'bn' ? 'মাতার নাম' : "Mother's Name"}
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={motherName} 
                  onChange={(e) => setMotherName(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <UserCheck size={11} className="text-[#2563EB]" /> 
                  {t('guardian_name', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="text" 
                  placeholder={lang === 'bn' ? 'অভিভাবকের নাম (পিতা না হলে/ঐচ্ছিক)' : 'Guardian Name (if other than father)'}
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={guardianName} 
                  onChange={(e) => setGuardianName(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between px-2">
                  <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider`}>
                    <Hash size={11} className="text-[#2563EB]" /> 
                    {lang === 'bn' ? 'রেজি: নম্বর' : 'Registration No.'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {isAutoRegAssigned && (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 inline-flex items-center gap-1">
                        <Sparkles size={9} />
                        {lang === 'bn' ? 'অটো' : 'Auto'}
                      </span>
                    )}
                    {!isEditing && autoRegEnabled && (
                      <button
                        type="button"
                        onClick={() => loadNextAutoRegNumber(true)}
                        disabled={autoRegLoading}
                        className="text-[10px] font-black text-blue-600 hover:text-blue-700 dark:text-blue-400 flex items-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                      >
                        {autoRegLoading ? <Loader2 size={10} className="animate-spin" /> : '⚡'}
                        <span>{lang === 'bn' ? 'পরবর্তী নম্বর' : 'Next Auto'}</span>
                      </button>
                    )}
                  </div>
                </div>
                <input 
                  type="text" 
                  placeholder={autoRegLoading ? (lang === 'bn' ? 'অটো নম্বর লোড হচ্ছে...' : 'Loading auto ID...') : 'Registration ID'}
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={registrationNumber} 
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setRegistrationNumber(nextVal);
                    setHasManualRegNo(Boolean(nextVal.trim()));
                    setIsAutoRegAssigned(false);
                  }} 
                />
              </div>

              {Boolean((madrasah?.config_json as any)?.modules?.biometric_device_sync !== false) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-2">
                    <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider`}>
                      <UserCheck size={11} className="text-[#2563EB]" /> 
                      {lang === 'bn' ? 'বায়োমেট্রিক আইডি (শুধুমাত্র সংখ্যা)' : 'Biometric ID (Numeric Only)'}
                    </label>
                    <button
                      type="button"
                      onClick={() => autoGenerateNumericBioId()}
                      className="text-[10px] font-black text-blue-600 hover:text-blue-700 dark:text-blue-400 flex items-center gap-1 active:scale-95 transition-all"
                      title={lang === 'bn' ? 'স্বয়ংক্রিয় ইউনিক বায়োমেট্রিক আইডি তৈরি করুন' : 'Auto-generate unique numeric ID'}
                    >
                      ⚡ {lang === 'bn' ? 'অটো জেনারেট' : 'Auto Generate'}
                    </button>
                  </div>
                  <div className="relative">
                    <input 
                      type="text" 
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder={lang === 'bn' ? "মেশিনের আইডি (যেমন: 101, 205)" : "Machine ID (e.g., 101, 205)"}
                      className={`w-full h-[54px] px-5 pr-28 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-mono font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                      value={biometricId} 
                      onChange={(e) => handleBiometricIdChange(e.target.value)} 
                    />
                    <button
                      type="button"
                      onClick={() => autoGenerateNumericBioId()}
                      className="absolute right-2 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 text-[11px] font-black hover:bg-blue-100 dark:hover:bg-blue-900/50 active:scale-95 transition-all flex items-center gap-1"
                    >
                      ⚡ {lang === 'bn' ? 'অটো' : 'Auto'}
                    </button>
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 px-2">
                    {lang === 'bn' ? '💡 ZKTeco K40 মেশিনের জন্য শুধুমাত্র সংখ্যা (0-9) হতে হবে।' : '💡 Must be numeric digits only (0-9) for ZKTeco machine.'}
                  </p>
                </div>
              )}

              <DobPicker
                label={t('dob', lang, madrasah?.institution_type)}
                value={dob}
                onChange={setDob}
                lang={lang}
                isDark={isDark}
              />

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <AlertCircle size={11} className="text-[#2563EB]" /> 
                  {lang === 'bn' ? 'রক্তের গ্রুপ' : 'Blood Group'}
                </label>
                <select 
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm appearance-none`} 
                  value={bloodGroup} 
                  onChange={(e) => setBloodGroup(e.target.value)} 
                >
                  <option value="">{lang === 'bn' ? 'নির্বাচন করুন' : 'Select'}</option>
                  <option value="A+">A+</option>
                  <option value="A-">A-</option>
                  <option value="B+">B+</option>
                  <option value="B-">B-</option>
                  <option value="O+">O+</option>
                  <option value="O-">O-</option>
                  <option value="AB+">AB+</option>
                  <option value="AB-">AB-</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                <List size={11} className="text-[#2563EB]" /> 
                {t('address', lang, madrasah?.institution_type)}
              </label>
              <textarea 
                placeholder="Full Address"
                className={`w-full min-h-[100px] p-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm resize-none`} 
                value={address} 
                onChange={(e) => setAddress(e.target.value)} 
              />
            </div>
          </div>

          {/* Section: Academic & Contact */}
          <div className={`space-y-5 pt-4 border-t ${isDark ? 'border-slate-700' : 'border-slate-50'}`}>
            <div className="flex items-center gap-3 px-2">
              <div className="w-1.5 h-5 bg-[#2563EB] rounded-full" />
              <h3 className={`text-[11px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E3A8A]'} uppercase tracking-widest`}>{lang === 'bn' ? 'একাডেমিক ও যোগাযোগ' : 'Academic & Contact'}</h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {academicYears.length > 0 && (
                <div className="space-y-2">
                  <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                    <Calendar size={11} className="text-[#2563EB]" /> 
                    {lang === 'bn' ? 'শিক্ষাবর্ষ (সেশন)' : 'Academic Year'}
                  </label>
                  <div className="relative">
                    <select 
                      disabled={isEditingPromotedStudent}
                      className={`w-full h-[54px] px-4 pr-10 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm appearance-none ${isEditingPromotedStudent ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                      value={selectedAcademicYearId} 
                      onChange={(e) => setSelectedAcademicYearId(e.target.value)}
                    >
                      {academicYears.map((ay) => {
                        const isActive = ay.status === 'active';
                        return (
                          <option key={ay.id} value={ay.id}>
                            {ay.year_name} {isActive ? (lang === 'bn' ? '— (বর্তমান সক্রিয়)' : '— (Active)') : (lang === 'bn' ? '— (অগ্রিম ভর্তি)' : '— (Advance Year)')}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown size={16} className="text-[#2563EB] absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <Hash size={11} className="text-[#2563EB]" /> 
                  {t('roll', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="text" 
                  inputMode="numeric"
                  pattern="[0-9০-৯]*"
                  placeholder="00"
                  disabled={isEditingPromotedStudent}
                  className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] font-black text-lg outline-none text-center focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm ${isEditingPromotedStudent ? 'opacity-60 cursor-not-allowed' : ''}`} 
                  value={roll} 
                  onChange={(e) => setRoll(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <BookOpen size={11} className="text-[#2563EB]" /> 
                  {t('section', lang)}
                </label>
                <input 
                  type="text" 
                  disabled={isEditingPromotedStudent}
                  placeholder={lang === 'bn' ? 'উদা: ক শাখা / বিজ্ঞান' : 'e.g. Sec A / Science'}
                  className={`w-full h-[54px] px-5 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm ${isEditingPromotedStudent ? 'opacity-60 cursor-not-allowed' : ''}`} 
                  value={section} 
                  onChange={(e) => setSection(e.target.value)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <List size={11} className="text-[#2563EB]" /> 
                  {isCoaching
                    ? (lang === 'bn' ? 'মূল ব্যাচ (Primary Batch)' : 'Primary Batch')
                    : (lang === 'bn' ? 'মূল শ্রেণি' : 'Main Class')}
                </label>
                <div 
                  onClick={() => { if (!isEditingPromotedStudent) setShowClassModal(true); }} 
                  className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 hover:border-blue-500/50' : 'bg-slate-50 border-slate-100 hover:border-[#2563EB]/30'} border-2 rounded-[1.2rem] flex items-center justify-between transition-all shadow-sm group ${isEditingPromotedStudent ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer active:scale-[0.98]'}`}
                >
                  <span className={`font-black ${isDark ? 'text-white' : 'text-[#1E293B]'} truncate text-sm leading-none font-noto`}>{getSelectedClassName()}</span>
                  <ChevronDown size={16} className="text-[#2563EB] shrink-0 group-hover:translate-y-0.5 transition-transform" />
                </div>
              </div>

              {isCoaching ? (
                <div className="space-y-2">
                  <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                    <BookOpen size={11} className="text-indigo-500" />
                    {lang === 'bn' ? 'অতিরিক্ত ব্যাচসমূহ (Extra Batches — ঐচ্ছিক)' : 'Extra Batches (Optional)'}
                  </label>
                  <div className={`min-h-[54px] p-2.5 rounded-[1.2rem] border-2 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-100'} flex flex-wrap gap-1.5 items-center`}>
                    {classes.filter((c) => c.id !== classId).length === 0 ? (
                      <span className="text-[11px] font-bold text-slate-400 px-1.5 font-noto">
                        {lang === 'bn' ? 'অন্য কোনো ব্যাচ নেই' : 'No other batches available'}
                      </span>
                    ) : (
                      classes
                        .filter((c) => c.id !== classId)
                        .map((cls) => {
                          const selected = extraBatchIds.includes(cls.id);
                          return (
                            <button
                              key={cls.id}
                              type="button"
                              onClick={() =>
                                setExtraBatchIds((prev) =>
                                  prev.includes(cls.id)
                                    ? prev.filter((id) => id !== cls.id)
                                    : [...prev, cls.id]
                                )
                              }
                              className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto border transition-all active:scale-95 flex items-center gap-1 ${
                                selected
                                  ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                                  : isDark
                                    ? 'bg-slate-800 border-slate-700 text-slate-300 hover:border-indigo-500/60'
                                    : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'
                              }`}
                            >
                              {selected && <Check size={12} strokeWidth={3} />}
                              <span>{cls.class_name}</span>
                            </button>
                          );
                        })
                    )}
                  </div>
                  <p className={`text-[10px] font-bold leading-snug px-2 font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {lang === 'bn'
                      ? '💡 নির্বাচিত অতিরিক্ত ব্যাচগুলোতেও এই শিক্ষার্থীর হাজিরা ও মডেল টেস্ট নেওয়া যাবে।'
                      : '💡 Student will appear in attendance and quick model tests for selected extra batches.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                    <BookOpen size={11} className="text-indigo-500" /> 
                    {lang === 'bn' ? 'সাব-ক্লাস / অতিরিক্ত ক্লাস (ঐচ্ছিক)' : 'Sub-Class (Optional)'}
                  </label>
                  <div className="relative">
                    <select
                      className={`w-full h-[54px] px-4 pr-10 ${isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] outline-none font-black text-sm focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm appearance-none cursor-pointer font-noto`}
                      value={subClassId}
                      onChange={(e) => setSubClassId(e.target.value)}
                    >
                      <option value="">{lang === 'bn' ? 'কোনোটি নয় (None)' : 'None'}</option>
                      {classes.filter(c => c.id !== classId).map(cls => (
                        <option key={cls.id} value={cls.id}>
                          {cls.class_name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={16} className="text-indigo-500 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <p className={`text-[10px] font-bold leading-snug px-2 font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {lang === 'bn'
                      ? '💡 শিক্ষার্থী মূলত মূল শ্রেণিতে থাকবে ও সেখান থেকে বেতন/হিসাব পরিচালিত হবে; সাব-ক্লাস শুধু হাজিরা ও তালিকার জন্য যুক্ত হবে।'
                      : '💡 Fees & accounting remain under the Main Class; Sub-Class only includes the student in attendance and class lists.'}
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <Phone size={11} className="text-[#2563EB]" /> 
                  {t('phone_primary_wa', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="tel" 
                  required 
                  placeholder="01XXXXXXXXX"
                  className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={phone} 
                  onChange={(e) => handlePhoneChange(e.target.value, setPhone)} 
                />
              </div>

              <div className="space-y-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider px-2`}>
                  <Phone size={11} className="text-[#2563EB]" /> 
                  {t('phone_secondary_15', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="tel" 
                  placeholder="Optional Number"
                  className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-[#2563EB]/5 transition-all shadow-sm`} 
                  value={phone2} 
                  onChange={(e) => handlePhoneChange(e.target.value, setPhone2)} 
                />
              </div>
            </div>

            {/* Residential / Non-Residential / Day-Care Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2">
                <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'} uppercase tracking-wider`}>
                  <Home size={11} className="text-[#2563EB]" />
                  {lang === 'bn' ? 'আবাসিক ধরন' : 'Residential Status'}
                </label>
                {isHostelEnabled && residentialType !== 'non_residential' && (
                  <span className={`text-[10px] font-bold ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                    {lang === 'bn' ? 'হোস্টেলে স্বয়ংক্রিয়ভাবে যুক্ত হবে' : 'Auto-synced to Hostel'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'non_residential' as HostelResidentialType,
                      label: lang === 'bn' ? 'অনাবাসিক' : 'Non-Residential',
                    },
                    {
                      id: 'residential' as HostelResidentialType,
                      label: lang === 'bn' ? 'আবাসিক' : 'Residential',
                    },
                    {
                      id: 'day_care' as HostelResidentialType,
                      label: lang === 'bn' ? 'ডে-কেয়ার' : 'Day-Care',
                    },
                  ] as const
                ).map((opt) => {
                  const active = residentialType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setResidentialType(opt.id)}
                      className={`h-[48px] px-3 rounded-[1.1rem] border-2 text-xs sm:text-sm font-black font-noto transition-all active:scale-[0.98] cursor-pointer ${
                        active
                          ? opt.id === 'residential'
                            ? 'bg-emerald-600 border-emerald-600 text-white shadow-md shadow-emerald-600/20'
                            : opt.id === 'day_care'
                            ? 'bg-amber-500 border-amber-500 text-white shadow-md shadow-amber-500/20'
                            : 'bg-[#2563EB] border-[#2563EB] text-white shadow-md shadow-blue-600/20'
                          : isDark
                          ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600'
                          : 'bg-slate-50 border-slate-100 text-slate-700 hover:border-blue-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Advance admission notice if non-active year selected */}
            {(() => {
              const selectedAy = academicYears.find(y => y.id === selectedAcademicYearId);
              if (selectedAy && selectedAy.status !== 'active') {
                return (
                  <div className={`p-4 rounded-2xl border flex items-center gap-3 animate-in fade-in duration-300 ${isDark ? 'bg-amber-950/40 border-amber-800/60 text-amber-300' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                    <span className="text-xl shrink-0">⚡</span>
                    <div className="space-y-0.5">
                      <h4 className="text-xs font-black uppercase tracking-wider">
                        {lang === 'bn' ? `অগ্রিম ভর্তি: ${selectedAy.year_name} শিক্ষাবর্ষ` : `Advance Admission: ${selectedAy.year_name}`}
                      </h4>
                      <p className="text-xs font-semibold leading-relaxed">
                        {lang === 'bn'
                          ? `এই শিক্ষার্থী ${selectedAy.year_name} শিক্ষাবর্ষে সংরক্ষিত থাকবে। বর্তমান সক্রিয় শিক্ষাবর্ষের মোট শিক্ষার্থী, হাজিরা বা লেজারে যুক্ত হবে না। শিক্ষাবর্ষ পরিবর্তন করলে যাবতীয় কার্যক্রম চালু হবে।`
                          : `This student will be saved in ${selectedAy.year_name}. They will not count towards current active year's student count, attendance, or fees until this academic year is activated.`}
                      </p>
                    </div>
                  </div>
                );
              }
              return null;
            })()}
          </div>
        </div>

        {/* Coaching Center Phase 1: Admission Date, Expiry & Course/Installment Setup */}
        {isCoaching && (() => {
          const totalNum = parseNumericInput(courseFeeTotal) ?? 0;
          const paidNum = parseNumericInput(courseFeePaid) ?? 0;
          const remainingDue = Math.max(0, Math.round((totalNum - paidNum) * 100) / 100);
          const selectedBatchObj = classes.find((c) => c.id === classId);

          return (
            <div className={`p-5 sm:p-7 rounded-[2.2rem] border-2 transition-all duration-300 space-y-5 ${
              isDark
                ? 'bg-slate-800/80 border-emerald-500/30 shadow-none'
                : 'bg-white border-emerald-100 shadow-[0_15px_40px_-20px_rgba(16,185,129,0.12)]'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b-2 border-slate-100 dark:border-slate-700/70">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}>
                    <Banknote size={20} />
                  </div>
                  <div>
                    <h3 className={`text-base sm:text-lg font-black font-noto tracking-tight ${isDark ? 'text-white' : 'text-[#0F172A]'}`}>
                      {lang === 'bn' ? 'কোচিং ভর্তি ও কোর্স ফি' : 'Coaching Admission & Course Fee'}
                    </h3>
                    <p className={`text-[10px] font-bold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {lang === 'bn' ? 'ভর্তির তারিখ, মেয়াদ ও পেমেন্ট ধরন নির্ধারণ করুন' : 'Configure admission date, expiry & billing mode'}
                    </p>
                  </div>
                </div>
                {selectedBatchObj && (selectedBatchObj.batch_days || selectedBatchObj.batch_time) && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedBatchObj.batch_days && (
                      <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-blue-500/15 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                        {selectedBatchObj.batch_days}
                      </span>
                    )}
                    {selectedBatchObj.batch_time && (
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-100'}`}>
                        <Clock size={10} /> {selectedBatchObj.batch_time}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 1. Billing Mode Toggle */}
              <div className="space-y-2">
                <label className={`text-[10px] font-black uppercase tracking-wider px-1 ${isDark ? 'text-emerald-400' : 'text-emerald-700'} font-noto`}>
                  {lang === 'bn' ? 'পেমেন্ট ধরন' : 'Billing Mode'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setBillingMode('monthly');
                      if (!isEditing && !manualNextDueRef.current) {
                        setNextDueDate(addMonthsToIsoDate(admissionDate || getTodayIsoDate(), 1));
                      }
                    }}
                    className={`p-3.5 rounded-2xl border-2 text-left transition-all active:scale-[0.98] ${
                      billingMode === 'monthly'
                        ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-md'
                        : isDark
                        ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-blue-500/40'
                        : 'bg-slate-50 border-slate-100 text-slate-700 hover:border-blue-200'
                    }`}
                  >
                    <p className="text-sm font-black font-noto">
                      {lang === 'bn' ? 'মাসিক বেতন (Monthly)' : 'Monthly Tuition'}
                    </p>
                    <p className={`text-[10px] font-bold mt-0.5 font-noto ${billingMode === 'monthly' ? 'text-blue-100' : 'text-slate-400'}`}>
                      {lang === 'bn' ? 'ভর্তির তারিখ থেকে প্রতি মাসে বেতন' : 'Bills monthly from admission date'}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setBillingMode('course_package')}
                    className={`p-3.5 rounded-2xl border-2 text-left transition-all active:scale-[0.98] ${
                      billingMode === 'course_package'
                        ? 'bg-emerald-600 border-emerald-600 text-white shadow-md'
                        : isDark
                        ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500/40'
                        : 'bg-slate-50 border-slate-100 text-slate-700 hover:border-emerald-200'
                    }`}
                  >
                    <p className="text-sm font-black font-noto">
                      {lang === 'bn' ? 'কোর্স প্যাকেজ / কিস্তি' : 'Course Package / Installment'}
                    </p>
                    <p className={`text-[10px] font-bold mt-0.5 font-noto ${billingMode === 'course_package' ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {lang === 'bn' ? 'নির্দিষ্ট কোর্স ফি কিস্তিতে পরিশোধ' : 'Fixed total fee paid in installments'}
                    </p>
                  </button>
                </div>
              </div>

              {/* 2. Admission Date & Expiry Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'}`}>
                    <Calendar size={12} /> {lang === 'bn' ? 'ভর্তির তারিখ' : 'Admission Date'}
                  </label>
                  <input
                    type="date"
                    value={admissionDate}
                    onChange={(e) => handleAdmissionDateChange(e.target.value)}
                    className={`w-full h-[52px] px-4 rounded-[1.2rem] border-2 font-black text-sm outline-none transition-all ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500'
                        : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
                    <Calendar size={12} /> {lang === 'bn' ? 'মেয়াদ শেষের তারিখ (ঐচ্ছিক)' : 'Course End Date (Optional)'}
                  </label>
                  <input
                    type="date"
                    value={courseEndDate}
                    onChange={(e) => {
                      manualCourseEndRef.current = true;
                      setSelectedDurationMonths(null);
                      setCourseEndDate(e.target.value);
                    }}
                    className={`w-full h-[52px] px-4 rounded-[1.2rem] border-2 font-black text-sm outline-none transition-all ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white focus:border-amber-500'
                        : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-amber-500'
                    }`}
                  />
                </div>
              </div>

              {/* 3. Quick Duration Selector */}
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1 font-noto">
                  {lang === 'bn' ? 'মেয়াদ (মাস) দ্রুত সিলেক্টর' : 'Quick Duration Selector'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {COACHING_DURATION_PRESETS.map((m) => {
                    const active = selectedDurationMonths === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => handleApplyDurationPreset(m)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black font-noto border-2 transition-all active:scale-95 ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                            : isDark
                            ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-indigo-500/50'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
                        }`}
                      >
                        {lang === 'bn' ? `${toBengaliDigits(m)} মাস` : `${m} Month${m > 1 ? 's' : ''}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Billing-Mode Specific Fields */}
              {billingMode === 'course_package' ? (
                <div className={`p-4 rounded-2xl border-2 space-y-4 ${isDark ? 'bg-slate-900/70 border-emerald-500/25' : 'bg-emerald-50/50 border-emerald-100'}`}>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="space-y-1.5">
                      <label className={`text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                        {lang === 'bn' ? 'মোট কোর্স ফি (৳)' : 'Total Course Fee (৳)'}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={courseFeeTotal}
                        onChange={(e) => {
                          manualCourseFeeRef.current = true;
                          setCourseFeeTotal(e.target.value);
                        }}
                        placeholder="5000"
                        className={`w-full h-[50px] px-4 rounded-xl border-2 font-black text-sm outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500' : 'bg-white border-emerald-200 text-slate-900 focus:border-emerald-500'
                        }`}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className={`text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-blue-400' : 'text-blue-700'}`}>
                        {isEditing
                          ? (lang === 'bn' ? 'মোট জমা হয়েছে (৳)' : 'Total Paid (৳)')
                          : (lang === 'bn' ? 'ভর্তির সময় জমা (৳)' : 'Paid at Admission (৳)')}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={courseFeePaid}
                        onChange={(e) => setCourseFeePaid(e.target.value)}
                        placeholder="0"
                        className={`w-full h-[50px] px-4 rounded-xl border-2 font-black text-sm outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500' : 'bg-white border-blue-200 text-slate-900 focus:border-blue-500'
                        }`}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1 font-noto">
                        {lang === 'bn' ? 'বকেয়া (স্বয়ংক্রিয়)' : 'Remaining Due'}
                      </label>
                      <div className={`w-full h-[50px] px-4 rounded-xl border-2 flex items-center font-black text-base font-noto ${
                        remainingDue > 0
                          ? isDark
                            ? 'bg-red-950/30 border-red-500/30 text-red-300'
                            : 'bg-red-50 border-red-200 text-red-600'
                          : isDark
                          ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      }`}>
                        {formatMoney(remainingDue, lang)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                    <div className="space-y-1.5">
                      <label className={`text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
                        {lang === 'bn' ? 'পরবর্তী কিস্তির তারিখ (ঐচ্ছিক)' : 'Next Installment Date (Optional)'}
                      </label>
                      <input
                        type="date"
                        value={nextDueDate}
                        onChange={(e) => {
                          manualNextDueRef.current = true;
                          setNextDueDate(e.target.value);
                        }}
                        className={`w-full h-[50px] px-4 rounded-xl border-2 font-black text-sm outline-none transition-all ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white focus:border-amber-500' : 'bg-white border-slate-200 text-slate-900 focus:border-amber-500'
                        }`}
                      />
                    </div>

                    {!isEditing && (
                      <label className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer select-none ${
                        isDark ? 'bg-slate-800/80 border-slate-700 text-slate-200' : 'bg-white border-emerald-200 text-slate-700'
                      }`}>
                        <input
                          type="checkbox"
                          checked={syncInitialPaymentToLedger}
                          onChange={(e) => setSyncInitialPaymentToLedger(e.target.checked)}
                          className="w-4 h-4 rounded accent-emerald-600 cursor-pointer shrink-0"
                        />
                        <span className="text-xs font-bold font-noto leading-tight">
                          {lang === 'bn'
                            ? 'ভর্তির সময় জমা টাকা আয়-ব্যয় লেজারে যোগ করুন'
                            : 'Record initial payment in accounting ledger'}
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 sm:max-w-xs">
                  <label className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider px-1 font-noto ${isDark ? 'text-blue-400' : 'text-[#1E40AF]'}`}>
                    <Calendar size={12} /> {lang === 'bn' ? 'পরবর্তী পেমেন্ট তারিখ (ঐচ্ছিক)' : 'Next Payment Date (Optional)'}
                  </label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => {
                      manualNextDueRef.current = true;
                      setNextDueDate(e.target.value);
                    }}
                    className={`w-full h-[52px] px-4 rounded-[1.2rem] border-2 font-black text-sm outline-none transition-all ${
                      isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-blue-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-[#2563EB]'
                    }`}
                  />
                </div>
              )}
            </div>
          );
        })()}

        {/* Optional Admission Fields Section */}
        <div className={`p-4 sm:p-7 rounded-[2rem] border-2 transition-all duration-300 ${isDark ? 'bg-slate-800/50 border-slate-700/50 hover:border-slate-600' : 'bg-white border-blue-50/80 hover:border-blue-100 shadow-[0_15px_40px_-20px_rgba(37,99,235,0.05)]'}`}>
          <div className="flex items-center justify-between mb-8 pb-4 border-b-2 border-slate-100 dark:border-slate-700">
            <div>
              <h2 className={`text-lg sm:text-xl font-black font-noto tracking-tight flex items-center gap-2 ${isDark ? 'text-white' : 'text-[#0F172A]'}`}>
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-inner ${isDark ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-50 text-indigo-500'}`}>
                  <BookOpen size={20} className="stroke-[2.5]" />
                </div>
                {lang === 'bn' ? 'অতিরিক্ত তথ্য (ঐচ্ছিক)' : 'Additional Information (Optional)'}
              </h2>
              <p className={`text-[11px] font-black uppercase tracking-[0.2em] mt-2 flex items-center gap-1.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {lang === 'bn' ? 'ভর্তি ফরমের জন্য' : 'For Admission Form'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-7">
            {/* Gender */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'লিঙ্গ' : 'Gender'}
              </label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
              >
                <option value="">{lang === 'bn' ? 'নির্বাচন করুন' : 'Select'}</option>
                <option value="male">{lang === 'bn' ? 'ছাত্র' : 'Male'}</option>
                <option value="female">{lang === 'bn' ? 'ছাত্রী' : 'Female'}</option>
                <option value="other">{lang === 'bn' ? 'অন্যান্য' : 'Other'}</option>
              </select>
            </div>

            {/* Nationality */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'জাতীয়তা' : 'Nationality'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'যেমন: বাংলাদেশী' : 'e.g. Bangladeshi'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
              />
            </div>

            {/* Religion */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'ধর্ম' : 'Religion'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'যেমন: ইসলাম' : 'e.g. Islam'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={religion}
                onChange={(e) => setReligion(e.target.value)}
              />
            </div>

            {/* Father's Occupation */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'পিতার পেশা' : "Father's Occupation"}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'যেমন: ব্যবসায়ী' : 'e.g. Businessman'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={fatherOccupation}
                onChange={(e) => setFatherOccupation(e.target.value)}
              />
            </div>

            {/* Mother's Occupation */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'মাতার পেশা' : "Mother's Occupation"}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'যেমন: গৃহিণী' : 'e.g. Housewife'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={motherOccupation}
                onChange={(e) => setMotherOccupation(e.target.value)}
              />
            </div>

            {/* Guardian Relation */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'অভিভাবকের সাথে সম্পর্ক' : 'Guardian Relation'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'যেমন: পিতা/মাতা' : 'e.g. Father'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={guardianRelation}
                onChange={(e) => setGuardianRelation(e.target.value)}
              />
            </div>

            {/* Previous Institution */}
            <div className="space-y-2 md:col-span-2 lg:col-span-1">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'পূর্ববর্তী প্রতিষ্ঠান' : 'Previous Institution'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'প্রতিষ্ঠানের নাম' : 'Institution Name'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={previousInstitution}
                onChange={(e) => setPreviousInstitution(e.target.value)}
              />
            </div>

            {/* Previous Class */}
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'পূর্ববর্তী শ্রেণী' : 'Previous Class'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'শ্রেণীর নাম' : 'Class Name'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={previousClass}
                onChange={(e) => setPreviousClass(e.target.value)}
              />
            </div>

            {/* Permanent Address */}
            <div className="space-y-2 md:col-span-2 lg:col-span-3">
              <label className={`flex items-center gap-2 text-[9px] font-black ${isDark ? 'text-indigo-400' : 'text-indigo-700'} uppercase tracking-wider px-2`}>
                {lang === 'bn' ? 'স্থায়ী ঠিকানা' : 'Permanent Address'}
              </label>
              <input
                type="text"
                placeholder={lang === 'bn' ? 'বিস্তারিত ঠিকানা লিখুন...' : 'Enter permanent address...'}
                className={`w-full h-[54px] px-4 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 focus:border-indigo-500' : 'bg-slate-50 border-slate-100 text-[#1E293B] focus:border-indigo-500'} border-2 rounded-[1.2rem] font-black text-sm outline-none focus:bg-transparent focus:ring-4 focus:ring-indigo-500/5 transition-all shadow-sm`}
                value={permanentAddress}
                onChange={(e) => setPermanentAddress(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Enhanced Submit Button */}
        <button 
          type="submit" 
          disabled={loading} 
          className="w-full h-[64px] bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white font-black rounded-[2rem] shadow-[0_25px_60px_-15px_rgba(37,99,235,0.3)] active:scale-95 transition-all flex items-center justify-center gap-3 text-base font-noto border border-white/10 uppercase tracking-[0.2em] relative overflow-hidden group disabled:opacity-50"
        >
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
          {loading ? <Loader2 className="animate-spin" size={28} /> : (
            <>
              <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center shadow-inner group-hover:rotate-12 transition-transform">
                <Save size={22} strokeWidth={2.5} />
              </div>
              <span className="drop-shadow-lg">{t('save', lang, madrasah?.institution_type)}</span>
            </>
          )}
        </button>
      </form>

      {showClassModal && createPortal(
        <div className="modal-overlay bg-[#080A12]/60 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className={`${isDark ? 'bg-slate-800 border-slate-700 shadow-2xl' : 'bg-white border-[#2563EB]/5 shadow-[0_40px_100px_rgba(37,99,235,0.15)]'} w-full max-w-sm rounded-[2.5rem] p-8 relative animate-in zoom-in-95 duration-300 border`}>
            <button onClick={() => setShowClassModal(false)} className="absolute top-8 right-8 text-slate-400 hover:text-[#2563EB] transition-all"><X size={22} strokeWidth={3} /></button>
            
            <div className="flex items-center gap-4 mb-6">
               <div className={`w-14 h-14 ${isDark ? 'bg-blue-900/30 border-blue-800/50 text-blue-400' : 'bg-blue-50 border-blue-100 text-[#2563EB]'} rounded-[1.5rem] flex items-center justify-center shrink-0 border shadow-inner`}>
                  <BookOpen size={28} />
               </div>
               <div>
                  <h2 className={`text-lg font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'} font-noto tracking-tight`}>{t('select_class', lang, madrasah?.institution_type)}</h2>
                  <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mt-1">Select a class</p>
               </div>
            </div>

            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-2 custom-scrollbar">
               {classes.map(cls => (
                 <button key={cls.id} type="button" onClick={() => { setClassId(cls.id); if (subClassId === cls.id) setSubClassId(''); setExtraBatchIds((prev) => prev.filter((id) => id !== cls.id)); setShowClassModal(false); }} className={`w-full p-4 rounded-[1.5rem] font-black transition-all flex items-center justify-between border-2 ${classId === cls.id ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-xl' : isDark ? 'bg-slate-900 border-slate-700 text-blue-400' : 'bg-slate-50 border-slate-100 text-[#1E3A8A]'}`}>
                    <span className="font-noto text-base">{cls.class_name}</span>
                    {classId === cls.id && <Check size={18} strokeWidth={4} />}
                 </button>
               ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {errorModal.show && createPortal(
         <div className="modal-overlay bg-[#080A12]/60 backdrop-blur-2xl animate-in fade-in duration-300">
            <div className={`${isDark ? 'bg-slate-800 border-red-900/30 shadow-2xl' : 'bg-white border-red-50 shadow-[0_40px_100px_rgba(239,68,68,0.2)]'} w-full max-w-sm p-10 rounded-[3.5rem] text-center space-y-6 animate-in zoom-in-95 duration-300 border`}>
               <div className={`w-20 h-20 ${isDark ? 'bg-red-900/20 border-red-800/30 text-red-400' : 'bg-red-50 border-red-100 text-red-500'} rounded-full flex items-center justify-center mx-auto shadow-inner border`}>
                 <AlertCircle size={40} />
               </div>
               <div>
                 <h3 className={`text-xl font-black ${isDark ? 'text-white' : 'text-slate-800'} font-noto tracking-tight`}>সতর্কবাণী</h3>
                 <p className={`font-bold ${isDark ? 'text-slate-400' : 'text-slate-400'} mt-2 text-[13px] leading-relaxed`}>{errorModal.message}</p>
               </div>
               <button onClick={() => setErrorModal({show: false, message: ''})} className={`w-full py-5 ${isDark ? 'bg-slate-900 text-blue-400' : 'bg-slate-100 text-[#2E0B5E]'} rounded-full font-black text-sm uppercase tracking-widest active:scale-95 transition-all`}>ঠিক আছে</button>
            </div>
         </div>,
         document.body
      )}
      <LiveCameraCaptureModal
        isOpen={showLiveCameraModal}
        onClose={() => setShowLiveCameraModal(false)}
        onCapture={(file, previewUrl) => handlePhotoFileChosen(file, previewUrl)}
        onFallbackToNativeCamera={(reason) => {
          setShowLiveCameraModal(false);
          setCameraToast(
            reason ||
              (lang === 'bn'
                ? 'লাইভ ক্যামেরা ব্যবহার করা যায়নি, ডিভাইস ক্যামেরা চালু হচ্ছে।'
                : 'Live camera unavailable, opening device camera.')
          );
          setTimeout(() => {
            fallbackCameraInputRef.current?.click();
          }, 120);
        }}
        lang={lang}
        isDark={isDark}
      />
    </div>
  );
};

export default StudentForm;
