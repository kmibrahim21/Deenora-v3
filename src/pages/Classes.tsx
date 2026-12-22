
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Plus, ChevronRight, BookOpen, Users, Edit3, Trash2, X, Check, Loader2, AlertCircle, AlertTriangle, Hash, Search, Phone, Calendar, Clock, Banknote } from 'lucide-react';
import { supabase, offlineApi } from 'supabase';
import { Class, Student, Language, Institution, Profile } from 'types';
import { t } from 'translations';
import { requestManager } from 'services/RequestManager';
import { CacheService } from 'services/cacheService';
import { isValidUUID } from 'utils/validation';
import { filterAndRankStudents } from 'utils/studentSearch';
import { extractStudentExtraFields } from 'utils/studentExtraFields';
import { fetchStudentsForAcademicYear } from 'utils/historicalYearStudents';
import {
  COACHING_DURATION_PRESETS,
  COACHING_WEEK_DAYS_BN,
  formatMoney,
  isCoachingInstitution,
  parseIntInput,
  parseNumericInput,
  toBengaliDigits,
  toggleBatchDayToken,
} from 'utils/coachingHelper';

export const sortMadrasahClasses = (classes: any[]) => {
  if (!classes || !Array.isArray(classes)) return [];
  return [...classes].sort((a, b) => {
    // Primary sort by sort_order (coerce to number to be safe)
    // Treat null/empty as unassigned, sending them to the bottom (999999). 
    const getOrder = (val: any) => {
      if (val === 0) return 0;
      if (val == null || String(val).trim() === '') return 999999;
      return Number(val);
    };

    const orderA = getOrder(a.sort_order);
    const orderB = getOrder(b.sort_order);
    
    if (orderA !== orderB) return orderA - orderB;
    
    // Fallback to alphabetical
    return (a.class_name || '').localeCompare((b.class_name || ''), 'bn', { numeric: true });
  });
};

interface ClassesProps {
  onClassClick: (cls: Class) => void;
  onStudentClick?: (student: Student) => void;
  lang: Language;
  madrasah: Institution | null;
  dataVersion: number;
  triggerRefresh: () => void;
  readOnly?: boolean;
  profile?: Profile | null;
  activeYear?: any;
  selectedYear?: any;
}

const Classes: React.FC<ClassesProps> = ({ onClassClick, onStudentClick, lang, madrasah, dataVersion, triggerRefresh, readOnly, profile, activeYear, selectedYear }) => {
  const effectiveInstitutionId = madrasah?.id;
  const [classes, setClasses] = useState<(Class & { student_count?: number; main_student_count?: number; sub_student_count?: number })[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newSortOrder, setNewSortOrder] = useState('');
  const [batchDays, setBatchDays] = useState('');
  const [batchTime, setBatchTime] = useState('');
  const [courseDurationMonths, setCourseDurationMonths] = useState('');
  const [defaultCourseFee, setDefaultCourseFee] = useState('');
  const [editingClass, setEditingClass] = useState<Class | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<(Class & { student_count?: number; main_student_count?: number; sub_student_count?: number }) | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Student[]>([]);
  const [searchingStudents, setSearchingStudents] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingStudentId, setOpeningStudentId] = useState<string | null>(null);
  const searchRequestIdRef = useRef(0);
  const searchIndexRef = useRef<{ key: string; students: Student[]; cachedAt: number } | null>(null);
  const isDark = madrasah?.theme === 'dark';
  const isCoaching = isCoachingInstitution(madrasah);
  const isDeleteClassEnabled = React.useMemo(() => {
    if (!madrasah?.config_json) return false;
    let cfg = madrasah.config_json as any;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; }
    }
    return cfg?.features?.delete_class === true;
  }, [madrasah?.config_json]);
  const canDeleteClass = isDeleteClassEnabled && (
    !profile ||
    profile?.role === 'super_admin' ||
    profile?.role === 'madrasah_admin' ||
    Boolean(profile?.permissions?.can_manage_classes)
  );

  const targetYear = selectedYear || activeYear;
  const isAdvanceOrHistorical = Boolean(targetYear && targetYear.status !== 'active');

  const activeYearId = React.useMemo(() => {
    if (targetYear?.id) return targetYear.id;
    if (!madrasah?.config_json) return null;
    let config = madrasah.config_json as any;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch (e) { config = {}; }
    }
    const yearId = config?.active_academic_year_id;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(yearId) ? yearId : null;
  }, [madrasah, targetYear]);

  useEffect(() => { 
    if (madrasah?.id) {
      // Force clear cache once to satisfy user request for fresh start
      requestManager.invalidatePattern(`classes:${effectiveInstitutionId}`);
      fetchClasses(); 
    }
  }, [dataVersion, madrasah?.id, activeYearId]);

  const allowedClassesKey = Array.isArray(profile?.permissions?.allowed_classes)
    ? profile.permissions.allowed_classes.join(',')
    : '';

  useEffect(() => {
    const trimmed = studentSearchQuery.trim();
    if (!trimmed || !effectiveInstitutionId) {
      searchRequestIdRef.current += 1;
      setSearchResults([]);
      setSearchingStudents(false);
      setSearchError(null);
      return;
    }

    const indexKey = `${effectiveInstitutionId}:${targetYear?.id || activeYearId || 'all'}:${targetYear?.status || 'active'}:${allowedClassesKey}:v${dataVersion}`;
    const now = Date.now();

    // Instant client-side search if the index for this institution/year is warm (< 5 min)
    if (
      searchIndexRef.current &&
      searchIndexRef.current.key === indexKey &&
      now - searchIndexRef.current.cachedAt < 5 * 60 * 1000
    ) {
      setSearchResults(filterAndRankStudents(searchIndexRef.current.students, trimmed).slice(0, 60));
      setSearchingStudents(false);
      setSearchError(null);
      return;
    }

    const reqId = ++searchRequestIdRef.current;
    setSearchingStudents(true);
    setSearchError(null);

    const timer = setTimeout(async () => {
      const loadSearchIndex = async (): Promise<Student[]> => {
        const CHUNK_SIZE = 1000;
        const MAX_PAGES = 5;
        const collected: Student[] = [];
        const hasAllowedClassesFilter = Boolean(
          profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0
        );

        const isArchivedTargetYear = Boolean(
          targetYear?.id &&
          isValidUUID(targetYear.id) &&
          (targetYear.status === 'archived' ||
            (activeYear?.id && targetYear.id !== activeYear.id && targetYear.status !== 'active' && targetYear.status !== 'upcoming'))
        );

        if (isArchivedTargetYear && targetYear) {
          const baseFields = `id, institution_id, student_name, name_en, guardian_phone, roll, guardian_name, class_id, sub_class_id, section, is_active, photo_url, academic_year_id, classes(class_name)`;
          let selectFields = baseFields;
          if ((window as any)._hasSubClassId === false) selectFields = selectFields.replace('sub_class_id, ', '');
          if ((window as any)._hasSection === false) selectFields = selectFields.replace('section, ', '');
          if ((window as any)._hasIsActive === false) selectFields = selectFields.replace('is_active, ', '');
          if ((window as any)._hasNameEn === false) selectFields = selectFields.replace('name_en, ', '');

          const reconstructed = await fetchStudentsForAcademicYear({
            institutionId: effectiveInstitutionId,
            targetYear,
            isArchivedYear: true,
            classes,
            selectFields,
            includeInactive: true,
          });

          const allowedSet = hasAllowedClassesFilter ? new Set(profile!.permissions!.allowed_classes!) : null;
          return reconstructed
            .map((s: any) => ({
              ...s,
              classes: Array.isArray(s.classes) ? s.classes[0] : s.classes,
            }))
            .filter((s: any) => {
              if (!allowedSet) return true;
              return allowedSet.has(s.class_id) || (s.sub_class_id && allowedSet.has(s.sub_class_id));
            }) as Student[];
        }

        const buildSelectFields = () => {
          const baseFields = `id, institution_id, student_name, name_en, guardian_phone, roll, guardian_name, class_id, sub_class_id, section, is_active, photo_url, academic_year_id, classes(class_name)`;
          let selectFields = baseFields;
          if ((window as any)._hasSubClassId === false) selectFields = selectFields.replace('sub_class_id, ', '');
          if ((window as any)._hasSection === false) selectFields = selectFields.replace('section, ', '');
          if ((window as any)._hasIsActive === false) selectFields = selectFields.replace('is_active, ', '');
          if ((window as any)._hasNameEn === false) selectFields = selectFields.replace('name_en, ', '');
          return selectFields;
        };

        const applyYearFilter = (query: any) => {
          if (targetYear?.id && isValidUUID(targetYear.id)) {
            if (targetYear.status === 'active') {
              return query.or(`academic_year_id.eq.${targetYear.id},academic_year_id.is.null`);
            }
            return query.eq('academic_year_id', targetYear.id);
          } else if (activeYearId && isValidUUID(activeYearId)) {
            return query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
          }
          return query;
        };

        for (let pageIdx = 0; pageIdx < MAX_PAGES; pageIdx++) {
          const from = pageIdx * CHUNK_SIZE;
          const to = from + CHUNK_SIZE - 1;
          const selectFields = buildSelectFields();

          let query = supabase
            .from('students')
            .select(selectFields)
            .eq('institution_id', effectiveInstitutionId)
            .order('roll', { ascending: true, nullsFirst: false })
            .order('id', { ascending: true })
            .range(from, to);

          if (hasAllowedClassesFilter) {
            query = query.in('class_id', profile!.permissions!.allowed_classes!);
          }
          query = applyYearFilter(query);

          const { data, error } = await query;

          if (error) {
            if ((window as any)._hasSubClassId === undefined && (error.code === 'PGRST204' || error.message?.includes('sub_class_id'))) {
              (window as any)._hasSubClassId = false;
              return loadSearchIndex();
            }
            if ((window as any)._hasSection === undefined && (error.code === 'PGRST204' || error.message?.includes('section'))) {
              (window as any)._hasSection = false;
              return loadSearchIndex();
            }
            if ((window as any)._hasNameEn === undefined && (error.code === 'PGRST204' || error.message?.includes('name_en'))) {
              (window as any)._hasNameEn = false;
              return loadSearchIndex();
            }
            if ((window as any)._hasIsActive === undefined && (error.code === 'PGRST204' || error.message?.includes('is_active'))) {
              (window as any)._hasIsActive = false;
              return loadSearchIndex();
            }
            throw error;
          }

          const rows = ((data as unknown as any[]) || []).map((s) => ({
            ...s,
            classes: Array.isArray(s.classes) ? s.classes[0] : s.classes,
          })) as Student[];

          collected.push(...rows);
          if (rows.length < CHUNK_SIZE) break;
        }

        // For restricted teachers, also fetch students whose sub_class_id is in allowed_classes
        if (hasAllowedClassesFilter && (window as any)._hasSubClassId !== false) {
          try {
            let subQuery = supabase
              .from('students')
              .select(buildSelectFields())
              .eq('institution_id', effectiveInstitutionId)
              .in('sub_class_id', profile!.permissions!.allowed_classes!)
              .order('roll', { ascending: true, nullsFirst: false })
              .order('id', { ascending: true })
              .range(0, CHUNK_SIZE - 1);
            subQuery = applyYearFilter(subQuery);
            const { data: subData, error: subError } = await subQuery;
            if (subError) {
              if (subError.code === 'PGRST204' || subError.message?.includes('sub_class_id')) {
                (window as any)._hasSubClassId = false;
              }
            } else if (subData) {
              const seenIds = new Set(collected.map(s => s.id));
              (subData as unknown as any[]).forEach((s) => {
                if (!seenIds.has(s.id)) {
                  seenIds.add(s.id);
                  collected.push({
                    ...s,
                    classes: Array.isArray(s.classes) ? s.classes[0] : s.classes,
                  } as Student);
                }
              });
            }
          } catch {
            // Ignore sub_class_id search error gracefully
          }
        }

        return collected;
      };

      try {
        const allStudents = await loadSearchIndex();
        if (reqId !== searchRequestIdRef.current) return;
        searchIndexRef.current = { key: indexKey, students: allStudents, cachedAt: Date.now() };
        setSearchResults(filterAndRankStudents(allStudents, trimmed).slice(0, 60));
        setSearchingStudents(false);
      } catch (err: any) {
        if (reqId !== searchRequestIdRef.current) return;
        console.error('Student search error in Classes:', err);
        setSearchError(lang === 'bn' ? 'শিক্ষার্থী খুঁজতে সমস্যা হয়েছে' : 'Failed to search students');
        setSearchingStudents(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [studentSearchQuery, effectiveInstitutionId, activeYearId, targetYear?.id, targetYear?.status, dataVersion, profile?.role, allowedClassesKey, lang]);

  const handleOpenSearchedStudent = async (student: Student, matchedClass?: Class) => {
    if (!onStudentClick) {
      if (matchedClass) onClassClick(matchedClass);
      return;
    }
    if (openingStudentId === student.id) return;
    setOpeningStudentId(student.id);
    try {
      const extraFieldsStr = 'gender, nationality, religion, father_name, father_occupation, mother_occupation, guardian_relation, permanent_address, previous_institution, previous_class, ';
      const coachingFieldsStr = isCoaching ? 'admission_date, course_end_date, billing_mode, course_fee_total, course_fee_paid, next_due_date, ' : '';
      const baseFields = `id, institution_id, student_name, name_en, guardian_phone, guardian_phone_2, roll, guardian_name, mother_name, registration_number, class_id, sub_class_id, admission_number, date_of_birth, blood_group, address, academic_year_id, section, is_active, photo_url, notes, ${coachingFieldsStr}${(window as any)._hasExtraCols !== false ? extraFieldsStr : ''}classes(class_name)`;
      let selectFields = (window as any)._hasMotherName === false ? baseFields.replace('mother_name, ', '') : baseFields;
      if ((window as any)._hasSubClassId === false) selectFields = selectFields.replace('sub_class_id, ', '');
      if ((window as any)._hasSection === false) selectFields = selectFields.replace('section, ', '');
      if ((window as any)._hasIsActive === false) selectFields = selectFields.replace('is_active, ', '');
      if ((window as any)._hasNameEn === false) selectFields = selectFields.replace('name_en, ', '');

      const { data, error } = await supabase
        .from('students')
        .select(selectFields)
        .eq('id', student.id)
        .maybeSingle();

      if (!error && data) {
        const row: any = data;
        const extra = extractStudentExtraFields(row);
        const fullStudent: Student = {
          ...row,
          ...extra,
          classes: Array.isArray(row.classes) ? row.classes[0] : row.classes,
        };
        onStudentClick(fullStudent);
        return;
      }
    } catch (err) {
      console.warn('Could not load full student record, opening cached preview:', err);
    } finally {
      setOpeningStudentId(null);
    }
    onStudentClick(student);
  };

  const fetchClasses = async () => {
    if (!madrasah?.id) return;
    setLoading(true);
    
    const cacheKey = madrasah?.id ? `classes_${effectiveInstitutionId}` : 'classes';
    const cached = offlineApi.getCache(cacheKey);
    if (cached) setClasses(sortMadrasahClasses(cached));

    try {
      // 1. Fetch Classes (Cached)
      const { data: classesData, error } = await requestManager.cachedFetch(
        'classes',
        (q) => q.select('*').eq('institution_id', effectiveInstitutionId).order('sort_order', { ascending: true }),
        `classes:${effectiveInstitutionId}`,
        30 * 60 * 1000
      );
      if (error) throw error;
      
      if (classesData) {
        let filteredClasses = classesData;
        if (profile?.role === 'teacher' && profile?.permissions?.allowed_classes && profile.permissions.allowed_classes.length > 0) {
          filteredClasses = classesData.filter(cls => profile.permissions?.allowed_classes?.includes(cls.id));
        }

        // 2. Fetch Student Class Counts filtered strictly by academic year (reconstruct archived years via promotion_logs)
        const useSubClassCol = (window as any)._hasSubClassId !== false;
        let studentData: any[] | null = null;
        const isArchivedTargetYear = Boolean(
          targetYear?.id &&
          isValidUUID(targetYear.id) &&
          (targetYear.status === 'archived' ||
            (activeYear?.id && targetYear.id !== activeYear.id && targetYear.status !== 'active' && targetYear.status !== 'upcoming'))
        );

        if (isArchivedTargetYear && targetYear) {
          studentData = await fetchStudentsForAcademicYear({
            institutionId: effectiveInstitutionId,
            targetYear,
            isArchivedYear: true,
            classes: classesData as Class[],
            selectFields: useSubClassCol ? 'id, class_id, sub_class_id, academic_year_id' : 'id, class_id, academic_year_id',
            includeInactive: true,
          });
        } else {
          const countsRes = await requestManager.cachedFetch(
            'students',
            (q) => {
              let query = q.select(useSubClassCol ? 'class_id, sub_class_id, academic_year_id' : 'class_id, academic_year_id').eq('institution_id', effectiveInstitutionId);
              if (targetYear?.id) {
                query = query.eq('academic_year_id', targetYear.id);
              } else if (activeYearId) {
                query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
              }
              return query;
            },
            `student_counts:${effectiveInstitutionId}:${activeYearId || 'all'}:${targetYear?.status || 'active'}:${useSubClassCol ? 'sub' : 'main'}`,
            30 * 60 * 1000 // 30 mins
          );

          if (countsRes.error && useSubClassCol && (countsRes.error.code === 'PGRST204' || countsRes.error.message?.includes('sub_class_id'))) {
            (window as any)._hasSubClassId = false;
            const fallbackRes = await requestManager.cachedFetch(
              'students',
              (q) => {
                let query = q.select('class_id, academic_year_id').eq('institution_id', effectiveInstitutionId);
                if (targetYear?.id) {
                  query = query.eq('academic_year_id', targetYear.id);
                } else if (activeYearId) {
                  query = query.or(`academic_year_id.eq.${activeYearId},academic_year_id.is.null`);
                }
                return query;
              },
              `student_counts:${effectiveInstitutionId}:${activeYearId || 'all'}:${targetYear?.status || 'active'}:main`,
              30 * 60 * 1000
            );
            studentData = fallbackRes.data;
          } else {
            studentData = countsRes.data;
          }
        }
        
        const mainCounts: Record<string, number> = {};
        const subCounts: Record<string, number> = {};
        if (studentData) {
          studentData.forEach(s => {
            if (s.class_id) {
              mainCounts[s.class_id] = (mainCounts[s.class_id] || 0) + 1;
            }
            if (s.sub_class_id && s.sub_class_id !== s.class_id) {
              subCounts[s.sub_class_id] = (subCounts[s.sub_class_id] || 0) + 1;
            }
          });
        }

        const withCounts = filteredClasses.map(cls => {
          const mainCount = mainCounts[cls.id] || 0;
          const subCount = subCounts[cls.id] || 0;
          return {
            ...cls,
            student_count: mainCount + subCount,
            main_student_count: mainCount,
            sub_student_count: subCount
          };
        });
        const sorted = sortMadrasahClasses(withCounts);
        setClasses(sorted);
        offlineApi.setCache(cacheKey, sorted);
      }
    } catch (err) { 
      console.error('Fetch Classes Error:', err); 
    } finally { 
      setLoading(false); 
    }
  };

  const handleSaveClass = async () => {
    if (!newClassName.trim() || !madrasah) return;
    setModalLoading(true);
    
    let order: number | null = null;
    if (newSortOrder && newSortOrder.trim() !== '') {
      const bengaliToEnglish: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
      const eng = newSortOrder.replace(/[০-৯]/g, match => bengaliToEnglish[match]).trim();
      const parsed = parseInt(eng, 10);
      if (!isNaN(parsed)) {
        order = parsed;
      }
    }
    
    // Invalidate RequestManager cache immediately
    if (madrasah?.id) {
      await requestManager.invalidatePattern(`classes:${effectiveInstitutionId}`);
      await requestManager.invalidatePattern(`classes`);
    }

    const coachingBatchPayload = isCoaching
      ? {
          batch_days: batchDays.trim() || null,
          batch_time: batchTime.trim() || null,
          course_duration_months: parseIntInput(courseDurationMonths),
          default_course_fee: parseNumericInput(defaultCourseFee),
        }
      : {};

    try {
      if (editingClass) {
        // Optimistic Update
        const updatedClasses = classes.map(c =>
          c.id === editingClass.id
            ? { ...c, class_name: newClassName.trim(), sort_order: order, ...coachingBatchPayload }
            : c
        );
        const sorted = sortMadrasahClasses(updatedClasses);
        setClasses(sorted);
        if (madrasah?.id) {
          offlineApi.setCache(`classes_${effectiveInstitutionId}`, sorted);
        }
        
        if (navigator.onLine) {
          const updateFields = {
            class_name: newClassName.trim(),
            sort_order: order,
            ...coachingBatchPayload,
          };
          const { error } = await supabase.from('classes').update(updateFields).eq('id', editingClass.id);
          
          if (error) {
            // Fallback to API serverless endpoint if RLS restricts direct update
            const apiRes = await fetch('/api/classes', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'update',
                id: editingClass.id,
                ...updateFields
              })
            });
            if (!apiRes.ok) {
              const errJson = await apiRes.json().catch(() => ({}));
              throw new Error(errJson.error || error.message);
            }
          }
        } else {
          offlineApi.queueAction('classes', 'UPDATE', { 
            id: editingClass.id, 
            class_name: newClassName.trim(),
            sort_order: order,
            ...coachingBatchPayload
          });
        }
      } else {
        const tempId = crypto.randomUUID();
        const payload = { 
          id: tempId,
          class_name: newClassName.trim(), 
          institution_id: effectiveInstitutionId,
          sort_order: order,
          ...coachingBatchPayload
        };
        
        // Optimistic Update
        const updatedClasses = sortMadrasahClasses([...classes, { ...payload, student_count: 0 }]);
        setClasses(updatedClasses);
        if (madrasah?.id) {
          offlineApi.setCache(`classes_${effectiveInstitutionId}`, updatedClasses);
        }

        if (navigator.onLine) {
          const insertFields = {
            class_name: payload.class_name,
            institution_id: payload.institution_id,
            sort_order: payload.sort_order,
            ...coachingBatchPayload,
          };
          const selectCols = isCoaching
            ? 'id, class_name, institution_id, sort_order, created_at, batch_days, batch_time, course_duration_months, default_course_fee'
            : 'id, class_name, institution_id, sort_order, created_at';
          const { data, error } = await supabase.from('classes').insert(insertFields).select(selectCols).single();
          
          if (error) {
            // Fallback to API serverless endpoint if RLS restricts direct insert
            const apiRes = await fetch('/api/classes', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'create',
                ...insertFields
              })
            });
            if (!apiRes.ok) {
              const errJson = await apiRes.json().catch(() => ({}));
              throw new Error(errJson.error || error.message);
            }
            const resData = await apiRes.json();
            if (resData?.class) {
              setClasses(prev => prev.map(c => c.id === tempId ? { ...resData.class, student_count: 0 } : c));
            }
          } else if (data) {
             setClasses(prev => prev.map(c => c.id === tempId ? { ...(data as unknown as Class), student_count: 0 } : c));
          }
        } else {
          offlineApi.queueAction('classes', 'INSERT', payload);
        }
      }
      
      // Final cache clearing to be safe
      if (madrasah?.id) {
        await requestManager.invalidatePattern(`classes`);
      }
      
      setShowModal(false);
      setNewClassName('');
      setNewSortOrder('');
      setBatchDays('');
      setBatchTime('');
      setCourseDurationMonths('');
      setDefaultCourseFee('');
      setEditingClass(null);
      triggerRefresh();
    } catch (err: any) {
      alert(lang === 'bn' ? `ব্যর্থ হয়েছে: ${err.message}` : `Failed: ${err.message}`);
      fetchClasses();
    } finally { setModalLoading(false); }
  };

  const handleDeleteClass = async () => {
    if (!showDeleteConfirm || !madrasah || !effectiveInstitutionId) return;

    const classId = showDeleteConfirm.id;
    setModalLoading(true);
    setDeleteError(null);

    // Invalidate class, student, and dashboard caches
    requestManager.invalidatePattern(`classes:${effectiveInstitutionId}`);
    requestManager.invalidatePattern('fetch:students:');
    requestManager.invalidatePattern('dashboard_');
    requestManager.invalidatePattern(`stats:${effectiveInstitutionId}`);
    requestManager.invalidatePattern(`fees:${effectiveInstitutionId}`);

    const deleteDependentStudentRecords = async (studentIds: string[]) => {
      if (!studentIds.length) return;
      const dependentTables = [
        'attendance',
        'fees',
        'student_fee_settings',
        'exam_marks',
        'befaq_exam_marks',
        'befaq_results',
        'hifz_records',
        'hostel_allocations',
        'hostel_leaves',
        'hostel_meal_logs',
        'library_issues',
        'app_notifications',
      ];
      const CHUNK_SIZE = 200;
      for (let i = 0; i < studentIds.length; i += CHUNK_SIZE) {
        const chunk = studentIds.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          dependentTables.map(async (table) => {
            try {
              await supabase.from(table).delete().in('student_id', chunk);
            } catch {
              // ignore optional tables
            }
          })
        );
      }
    };

    try {
      // Optimistic Delete
      setClasses(prev => prev.filter(c => c.id !== classId));

      if (navigator.onLine) {
        let deletedViaApi = false;

        // 0. Clear sub_class_id references on students attending this class as a Sub-Class so they are NEVER deleted
        if ((window as any)._hasSubClassId !== false) {
          try {
            await supabase
              .from('students')
              .update({ sub_class_id: null })
              .eq('sub_class_id', classId)
              .eq('institution_id', effectiveInstitutionId);
          } catch {
            // ignore if sub_class_id column does not exist
          }
        }

        // 1. Fetch all students in this class (across all academic years)
        const { data: classStudents } = await supabase
          .from('students')
          .select('id')
          .eq('class_id', classId)
          .eq('institution_id', effectiveInstitutionId);

        const studentIds = (classStudents || []).map((s: any) => s.id).filter(Boolean);

        // 2. Delete dependent attendance/fee/marks records for those students
        await deleteDependentStudentRecords(studentIds);

        // 3. Delete students belonging to this class
        const { error: delStudentsError } = await supabase
          .from('students')
          .delete()
          .eq('class_id', classId)
          .eq('institution_id', effectiveInstitutionId);

        // 4. Delete class-level dependent records
        await Promise.all(
          ['attendance', 'sections', 'fee_structures', 'class_routines'].map(async (table) => {
            try {
              await supabase.from(table).delete().eq('class_id', classId);
            } catch {
              // ignore optional tables
            }
          })
        );

        // 5. Delete the class itself
        const { error } = delStudentsError
          ? { error: delStudentsError }
          : await supabase.from('classes').delete().eq('id', classId).eq('institution_id', effectiveInstitutionId);

        if (error) {
          // Fallback to serverless API endpoint (uses service role to complete cascade cleanly)
          const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
          const accessToken = sessionData?.session?.access_token;
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

          const apiRes = await fetch('/api/classes', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'delete',
              id: classId,
              institution_id: effectiveInstitutionId
            })
          });

          if (!apiRes.ok) {
            const errJson = await apiRes.json().catch(() => ({}));
            if (error.code === '23503' || error.message?.includes('foreign key constraint')) {
              throw new Error(lang === 'bn'
                ? 'এই শ্রেণিটি ডিলিট করা যাবে না কারণ এটি অন্যান্য তথ্যের (যেমন: ফি আদায়, পরীক্ষা, বা রুটিন) সাথে যুক্ত।'
                : 'This class cannot be deleted because it is linked to other records (e.g. fees, exams, routine).');
            } else {
              throw new Error(errJson.error || error.message);
            }
          }
          deletedViaApi = true;
        }

        // 6. If all classes are now deleted, clean up any legacy orphaned students (class_id IS NULL)
        if (!deletedViaApi) {
          const { count: remainingClasses } = await supabase
            .from('classes')
            .select('id', { count: 'exact', head: true })
            .eq('institution_id', effectiveInstitutionId);

          if (remainingClasses === 0) {
            const { data: orphanStudents } = await supabase
              .from('students')
              .select('id')
              .eq('institution_id', effectiveInstitutionId)
              .is('class_id', null);
            const orphanIds = (orphanStudents || []).map((s: any) => s.id).filter(Boolean);
            if (orphanIds.length > 0) {
              await deleteDependentStudentRecords(orphanIds);
              await supabase
                .from('students')
                .delete()
                .eq('institution_id', effectiveInstitutionId)
                .is('class_id', null);
            }
          }
        }

        // Update local IndexedDB student cache to remove deleted class students & orphans and clear sub_class_id references
        try {
          const cached = await CacheService.getCachedData('students', effectiveInstitutionId);
          if (Array.isArray(cached)) {
            const updated = cached
              .filter((s: any) => s.class_id && s.class_id !== classId)
              .map((s: any) => s.sub_class_id === classId ? { ...s, sub_class_id: null } : s);
            await CacheService.cacheData('students', effectiveInstitutionId, updated);
          }
        } catch {
          // ignore local cache update errors
        }
      } else {
        // Offline check (limited)
        offlineApi.queueAction('classes', 'DELETE', { id: classId });
      }

      setShowDeleteConfirm(null);
      setDeleteError(null);
      triggerRefresh();
    } catch (err: any) {
      setDeleteError(err.message || (lang === 'bn' ? 'শ্রেণি ডিলিট করতে সমস্যা হয়েছে।' : 'Failed to delete class.'));
      fetchClasses(); // Revert on failure
    } finally { setModalLoading(false); }
  };

  return (
    <>
      <div className="space-y-6 animate-in slide-in-from-right-4 duration-500 pb-20">

        <div className="flex items-center justify-between px-2">
          <div className="flex flex-col">
            <h1 className={`text-xl font-noto font-black ${isDark ? 'text-white' : 'text-[#1E293B]'}`}>
              {isCoaching ? (lang === 'bn' ? 'ব্যাচ ও শ্রেণিসমূহ' : 'Batches') : t('classes_title', lang, madrasah?.institution_type)}
            </h1>
          </div>
          {!readOnly && (
            <button onClick={() => { setNewClassName(''); setNewSortOrder(''); setBatchDays(''); setBatchTime(''); setCourseDurationMonths(''); setDefaultCourseFee(''); setEditingClass(null); setShowModal(true); }} className="bg-[#2563EB] text-white px-5 py-3 rounded-2xl text-[12px] font-black flex items-center gap-2 active:scale-95 transition-all border border-blue-100 shadow-premium">
              <Plus size={16} strokeWidth={4} /> {isCoaching ? (lang === 'bn' ? 'নতুন ব্যাচ' : 'New Batch') : t('new_class', lang, madrasah?.institution_type)}
            </button>
          )}
        </div>

        {/* Student Search Bar above Class List */}
        <div className="relative">
          <div className={`relative flex items-center ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200/80'} border rounded-[1.6rem] shadow-sm focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-[#2563EB]/15 transition-all`}>
            <Search size={18} className={`ml-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
            <input
              type="text"
              value={studentSearchQuery}
              onChange={(e) => setStudentSearchQuery(e.target.value)}
              placeholder={lang === 'bn' ? 'শিক্ষার্থীর নাম লিখে খুঁজুন...' : 'Search student by name...'}
              aria-label={lang === 'bn' ? 'শিক্ষার্থীর নাম লিখে খুঁজুন' : 'Search student by name'}
              className={`w-full px-3 py-3.5 bg-transparent outline-none text-sm font-noto font-bold ${isDark ? 'text-white placeholder:text-slate-500' : 'text-slate-800 placeholder:text-slate-400'}`}
            />
            {searchingStudents && (
              <Loader2 size={18} className="mr-3 shrink-0 animate-spin text-[#2563EB]" />
            )}
            {studentSearchQuery && (
              <button
                type="button"
                onClick={() => setStudentSearchQuery('')}
                aria-label={lang === 'bn' ? 'অনুসন্ধান মুছুন' : 'Clear search'}
                className={`mr-3 p-1.5 rounded-full transition-colors shrink-0 ${isDark ? 'text-slate-400 hover:bg-slate-700 hover:text-white' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'}`}
              >
                <X size={16} />
              </button>
            )}
          </div>

          {/* Search Results */}
          {studentSearchQuery.trim() !== '' && (
            <div className="mt-4 space-y-3 animate-in fade-in duration-200">
              <div className="flex items-center justify-between px-2">
                <p className={`text-xs font-black font-noto ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  {lang === 'bn' ? 'খুঁজে পাওয়া শিক্ষার্থী' : 'Matching Students'}
                  {!searchingStudents && !searchError ? ` (${searchResults.length})` : ''}
                </p>
                {searchResults.length === 60 && (
                  <span className="text-[10px] font-bold text-slate-400 font-noto">
                    {lang === 'bn' ? 'সর্বোচ্চ ৬০টি ফলাফল' : 'Top 60 results'}
                  </span>
                )}
              </div>

              {searchError ? (
                <div className={`${isDark ? 'bg-red-950/30 border-red-900/50 text-red-300' : 'bg-red-50 border-red-100 text-red-600'} border rounded-2xl p-4 text-xs font-bold flex items-center gap-2 font-noto`}>
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{searchError}</span>
                </div>
              ) : searchingStudents && searchResults.length === 0 ? (
                <div className={`${isDark ? 'bg-slate-800/60 border-slate-700 text-slate-400' : 'bg-white border-slate-100 text-slate-500'} border rounded-2xl p-6 text-center text-xs font-bold flex items-center justify-center gap-2 font-noto`}>
                  <Loader2 size={16} className="animate-spin text-[#2563EB]" />
                  <span>{lang === 'bn' ? 'শিক্ষার্থী খোঁজা হচ্ছে...' : 'Searching students...'}</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className={`${isDark ? 'bg-slate-800/60 border-slate-700 text-slate-400' : 'bg-white border-slate-100 text-slate-500'} border rounded-2xl p-6 text-center text-xs font-bold font-noto`}>
                  {lang === 'bn' ? `"${studentSearchQuery.trim()}" নামে কোনো শিক্ষার্থী পাওয়া যায়নি` : `No students found matching "${studentSearchQuery.trim()}"`}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                  {searchResults.map((student) => {
                    const matchedClass = classes.find((c) => c.id === student.class_id);
                    const subClassObj = student.sub_class_id && student.sub_class_id !== student.class_id
                      ? classes.find((c) => c.id === student.sub_class_id)
                      : undefined;
                    const className = student.classes?.class_name || matchedClass?.class_name || (lang === 'bn' ? 'শ্রেণি নির্ধারিত নয়' : 'Unassigned');
                    return (
                      <div
                        key={student.id}
                        onClick={() => handleOpenSearchedStudent(student, matchedClass || subClassObj)}
                        className={`${isDark ? 'bg-slate-800 border-slate-700 hover:border-blue-500/50' : 'bg-white border-slate-100 hover:border-blue-200'} p-3.5 rounded-[1.8rem] border flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition-all shadow-sm group`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {student.photo_url ? (
                            <img
                              src={student.photo_url}
                              alt={student.student_name}
                              className="w-11 h-11 rounded-2xl object-cover shrink-0 border border-slate-200 dark:border-slate-600"
                            />
                          ) : (
                            <div className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-base shrink-0 ${isDark ? 'bg-slate-700 text-blue-400' : 'bg-[#EAF4FF] text-[#2563EB]'}`}>
                              {student.student_name?.charAt(0) || 'শ'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className={`font-black text-sm font-noto truncate ${isDark ? 'text-white' : 'text-[#1E293B]'}`}>
                                {student.student_name}
                              </h4>
                              {student.is_active === false && (
                                <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300 font-noto">
                                  {lang === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                              <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg font-noto ${isDark ? 'bg-slate-700 text-blue-300' : 'bg-[#EAF4FF] text-[#2563EB]'}`}>
                                {className}
                              </span>
                              {subClassObj && (
                                <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg font-noto ${isDark ? 'bg-indigo-900/40 text-indigo-300 border border-indigo-700/40' : 'bg-indigo-50 text-indigo-600 border border-indigo-100'}`}>
                                  + {subClassObj.class_name}
                                </span>
                              )}
                              {student.roll != null && (
                                <span className={`text-[10px] font-bold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                  {lang === 'bn' ? `রোল: ${student.roll}` : `Roll: ${student.roll}`}
                                </span>
                              )}
                              {student.section && (
                                <span className={`text-[10px] font-bold font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                  ({student.section})
                                </span>
                              )}
                            </div>
                            {(student.guardian_name || student.guardian_phone) && (
                              <p className={`text-[10px] font-semibold mt-0.5 truncate flex items-center gap-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                                {student.guardian_name && <span className="truncate">{student.guardian_name}</span>}
                                {student.guardian_name && student.guardian_phone && <span>•</span>}
                                {student.guardian_phone && (
                                  <span className="inline-flex items-center gap-0.5 shrink-0">
                                    <Phone size={9} /> {student.guardian_phone}
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </div>
                        {openingStudentId === student.id ? (
                          <Loader2 size={17} className="animate-spin text-[#2563EB] shrink-0" />
                        ) : (
                          <ChevronRight size={17} strokeWidth={3} className={`${isDark ? 'text-slate-600 group-hover:text-blue-400' : 'text-blue-200 group-hover:text-[#2563EB]'} shrink-0 transition-colors`} />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 px-2">
                <p className={`text-xs font-black font-noto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {t('classes_title', lang, madrasah?.institution_type)}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 lg:gap-6">
          {classes.map(cls => (
            <div key={cls.id} onClick={() => onClassClick(cls)} className={`${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-100'} p-4 sm:p-5 rounded-[2.2rem] border flex items-center justify-between active:scale-[0.98] transition-all group shadow-bubble relative overflow-hidden`}>
              <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                <div className={`w-12 h-12 sm:w-14 sm:h-14 ${isDark ? 'bg-slate-700 text-blue-400 border-slate-600' : 'bg-blue-50 text-[#2563EB]'} rounded-2xl flex items-center justify-center shrink-0 border shadow-inner`}>
                  <BookOpen size={20} className="sm:size-6" />
                </div>
                <div className="min-w-0 flex-1 pr-2">
                  <div className="flex items-center gap-2">
                    <h3 className={`font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'} text-[16px] sm:text-[18px] font-noto line-clamp-2 leading-tight tracking-tight break-words`}>
                      {cls.class_name}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <Users size={12} className={isDark ? 'text-blue-400/60' : 'text-[#2563EB]/60'} />
                    <p className={`text-[9px] font-black ${isDark ? 'text-slate-400' : 'text-slate-400'} uppercase tracking-[0.1em]`}>
                      {cls.sub_student_count && cls.sub_student_count > 0
                        ? (lang === 'bn'
                            ? `${cls.student_count || 0} জন (মূল ${cls.main_student_count || 0} + সাব ${cls.sub_student_count})`
                            : `${cls.student_count || 0} Students (${cls.main_student_count || 0} Main + ${cls.sub_student_count} Sub)`)
                        : `${cls.student_count || 0} ${t('students_count', lang, madrasah?.institution_type)}`}
                    </p>
                  </div>
                  {isCoaching && (cls.batch_days || cls.batch_time || cls.course_duration_months || cls.default_course_fee) && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      {cls.batch_days && (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-blue-500/15 text-blue-300 border-blue-500/30' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                          <Calendar size={10} className="shrink-0" />
                          {cls.batch_days}
                        </span>
                      )}
                      {cls.batch_time && (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-emerald-50 text-emerald-700 border-emerald-100'}`}>
                          <Clock size={10} className="shrink-0" />
                          {cls.batch_time}
                        </span>
                      )}
                      {cls.course_duration_months ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' : 'bg-indigo-50 text-indigo-700 border-indigo-100'}`}>
                          {lang === 'bn' ? `${toBengaliDigits(cls.course_duration_months)} মাস` : `${cls.course_duration_months} mo`}
                        </span>
                      ) : null}
                      {cls.default_course_fee ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold font-noto border ${isDark ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-100'}`}>
                          <Banknote size={10} className="shrink-0" />
                          {formatMoney(Number(cls.default_course_fee), lang)}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {!readOnly && (
                  <>
                    <button onClick={(e) => {
                      e.stopPropagation();
                      setNewClassName(cls.class_name || '');
                      setNewSortOrder(cls.sort_order?.toString() || '');
                      setBatchDays(cls.batch_days || '');
                      setBatchTime(cls.batch_time || '');
                      setCourseDurationMonths(cls.course_duration_months != null ? String(cls.course_duration_months) : '');
                      setDefaultCourseFee(cls.default_course_fee != null ? String(cls.default_course_fee) : '');
                      setEditingClass(cls);
                      setShowModal(true);
                    }} 
                      className={`w-9 h-9 sm:w-10 sm:h-10 ${isDark ? 'bg-slate-700 text-blue-400 border-slate-600' : 'bg-blue-50 text-[#2563EB]'} rounded-xl flex items-center justify-center border active:scale-90 transition-all shadow-sm`}>
                      <Edit3 size={14} className="sm:size-4" />
                    </button>
                    {canDeleteClass && (
                      <button onClick={(e) => { e.stopPropagation(); setShowDeleteConfirm(cls); }} 
                        className={`w-9 h-9 sm:w-10 sm:h-10 ${isDark ? 'bg-red-900/30 text-red-400 border-red-900/50' : 'bg-red-50 text-red-500'} rounded-xl flex items-center justify-center border active:scale-90 transition-all shadow-sm`}>
                        <Trash2 size={14} className="sm:size-4" />
                      </button>
                    )}
                  </>
                )}
                <ChevronRight className={`${isDark ? 'text-slate-600 group-hover:text-blue-400' : 'text-blue-200 group-hover:text-[#2563EB]'} transition-colors ml-0.5`} size={18} strokeWidth={3} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {showModal && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className={`${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} w-full ${isCoaching ? 'max-w-md max-h-[90vh] overflow-y-auto' : 'max-w-sm'} rounded-[3rem] p-7 sm:p-9 shadow-bubble border relative animate-in zoom-in-95 duration-300`}>
            <button onClick={() => setShowModal(false)} className="absolute top-7 right-7 text-slate-300 hover:text-[#2563EB] transition-all"><X size={26} strokeWidth={3} /></button>
            

            <div className="flex items-center gap-4 mb-7">
               <div className={`w-14 h-14 ${isDark ? 'bg-slate-800 text-blue-400 border-slate-700' : 'bg-blue-50 text-[#2563EB]'} rounded-[1.5rem] flex items-center justify-center shrink-0 border shadow-inner`}>
                  <BookOpen size={28} />
               </div>
               <div>
                  <h2 className={`text-xl font-black ${isDark ? 'text-white' : 'text-[#1E3A8A]'} font-noto tracking-tight`}>
                    {isCoaching
                      ? editingClass
                        ? (lang === 'bn' ? 'ব্যাচ সম্পাদনা' : 'Edit Batch')
                        : (lang === 'bn' ? 'নতুন ব্যাচ' : 'New Batch')
                      : editingClass ? t('edit_class', lang, madrasah?.institution_type) : t('new_class', lang, madrasah?.institution_type)}
                  </h2>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">
                    {isCoaching ? 'Batch Information' : 'Class Information'}
                  </p>
               </div>
            </div>

            <div className="space-y-5">
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-2">
                  {isCoaching ? (lang === 'bn' ? 'ব্যাচের নাম' : 'Batch Name') : t('class_name_label', lang, madrasah?.institution_type)}
                </label>
                <input 
                  type="text" 
                  autoFocus
                  className={`w-full px-5 py-4 ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:bg-white'} border-2 rounded-[1.5rem] font-black text-base outline-none focus:border-[#2563EB]/30 transition-all shadow-inner font-noto`} 
                  value={newClassName} 
                  onChange={(e) => setNewClassName(e.target.value)}
                  placeholder={isCoaching ? (lang === 'bn' ? 'যেমন: HSC ফিজিক্স সকাল ব্যাচ' : 'e.g. HSC Physics Morning Batch') : 'যেমন: হিফয বিভাগ'}
                />
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] px-2">
                  <Hash size={12} /> সিরিয়াল নম্বর (Sorting)
                </label>
                <input 
                  type="text" 
                  inputMode="numeric"
                  pattern="[0-9০-৯]*"
                  className={`w-full px-5 py-4 ${isDark ? 'bg-slate-800 border-slate-700 text-white focus:bg-slate-800' : 'bg-slate-50 border-slate-100 text-[#1E3A8A] focus:bg-white'} border-2 rounded-[1.5rem] font-black text-base outline-none focus:border-[#2563EB]/30 transition-all shadow-inner`} 
                  value={newSortOrder} 
                  onChange={(e) => setNewSortOrder(e.target.value)}
                  placeholder="যেমন: ১"
                />
              </div>

              {isCoaching && (
                <div className={`p-4 rounded-[1.6rem] border-2 space-y-4 ${isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-blue-50/50 border-blue-100'}`}>
                  <div className="flex items-center gap-2 px-1">
                    <Calendar size={14} className="text-[#2563EB]" />
                    <span className={`text-xs font-black font-noto ${isDark ? 'text-blue-300' : 'text-[#1E3A8A]'}`}>
                      {lang === 'bn' ? 'ব্যাচ সময়সূচি ও কোর্স তথ্য (ঐচ্ছিক)' : 'Batch Schedule & Course Info (Optional)'}
                    </span>
                  </div>

                  {/* Weekly Days */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] px-1 font-noto">
                      {lang === 'bn' ? 'সাপ্তাহিক বার' : 'Batch Days'}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {COACHING_WEEK_DAYS_BN.map((day) => {
                        const selected = batchDays.split(',').map((p) => p.trim()).includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => setBatchDays((prev) => toggleBatchDayToken(prev, day))}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black font-noto border transition-all active:scale-95 ${
                              selected
                                ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-sm'
                                : isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-blue-500/50'
                                : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                            }`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={batchDays}
                      onChange={(e) => setBatchDays(e.target.value)}
                      placeholder={lang === 'bn' ? 'যেমন: শনি, সোম, বুধ' : 'e.g. Sat, Mon, Wed'}
                      className={`w-full px-4 py-3 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500' : 'bg-white border-slate-200 text-[#1E3A8A] placeholder:text-slate-400'} border-2 rounded-2xl font-bold text-sm outline-none focus:border-[#2563EB]/40 transition-all font-noto`}
                    />
                  </div>

                  {/* Batch Time */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] px-1 font-noto">
                      <Clock size={11} /> {lang === 'bn' ? 'ব্যাচের সময়' : 'Batch Time'}
                    </label>
                    <input
                      type="text"
                      value={batchTime}
                      onChange={(e) => setBatchTime(e.target.value)}
                      placeholder={lang === 'bn' ? 'যেমন: সকাল ৭:০০ - ৮:৩০' : 'e.g. 7:00 AM - 8:30 AM'}
                      className={`w-full px-4 py-3 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500' : 'bg-white border-slate-200 text-[#1E3A8A] placeholder:text-slate-400'} border-2 rounded-2xl font-bold text-sm outline-none focus:border-[#2563EB]/40 transition-all font-noto`}
                    />
                  </div>

                  {/* Course Duration Months */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] px-1 font-noto">
                      {lang === 'bn' ? 'কোর্সের মেয়াদ (মাস)' : 'Course Duration (Months)'}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {COACHING_DURATION_PRESETS.filter((m) => m !== 2).map((m) => {
                        const active = parseIntInput(courseDurationMonths) === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setCourseDurationMonths(String(m))}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-black font-noto border transition-all active:scale-95 ${
                              active
                                ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                                : isDark
                                ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-indigo-500/50'
                                : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                            }`}
                          >
                            {lang === 'bn' ? `${toBengaliDigits(m)} মাস` : `${m}m`}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={courseDurationMonths}
                      onChange={(e) => setCourseDurationMonths(e.target.value)}
                      placeholder={lang === 'bn' ? 'কাস্টম মাস (যেমন: 4)' : 'Custom months (e.g. 4)'}
                      className={`w-full px-4 py-3 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500' : 'bg-white border-slate-200 text-[#1E3A8A] placeholder:text-slate-400'} border-2 rounded-2xl font-bold text-sm outline-none focus:border-[#2563EB]/40 transition-all font-noto`}
                    />
                  </div>

                  {/* Default Course Fee */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] px-1 font-noto">
                      <Banknote size={11} /> {lang === 'bn' ? 'ডিফল্ট কোর্স ফি (৳)' : 'Default Course Fee (৳)'}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={defaultCourseFee}
                      onChange={(e) => setDefaultCourseFee(e.target.value)}
                      placeholder={lang === 'bn' ? 'যেমন: 5000' : 'e.g. 5000'}
                      className={`w-full px-4 py-3 ${isDark ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500' : 'bg-white border-slate-200 text-[#1E3A8A] placeholder:text-slate-400'} border-2 rounded-2xl font-bold text-sm outline-none focus:border-[#2563EB]/40 transition-all font-noto`}
                    />
                  </div>
                </div>
              )}

              <button onClick={handleSaveClass} disabled={modalLoading || !newClassName.trim()} className="w-full py-4 sm:py-5 bg-[#2563EB] text-white font-black rounded-full shadow-premium active:scale-[0.98] transition-all flex items-center justify-center gap-3 text-base sm:text-lg">
                {modalLoading ? <Loader2 className="animate-spin" size={22} /> : <><Check size={22} strokeWidth={4} /> {t('save', lang)}</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showDeleteConfirm && createPortal(
        <div className="modal-overlay bg-[#080A12]/40 backdrop-blur-2xl animate-in fade-in duration-300">
          <div className={`${isDark ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"} w-full max-w-sm rounded-[3.5rem] p-8 sm:p-10 shadow-bubble border text-center space-y-6 animate-in zoom-in-95 duration-300`}>
             <div className={`w-20 h-20 ${isDark ? "bg-red-900/30 text-red-400 border-red-900/50" : "bg-red-50 text-red-500"} rounded-full flex items-center justify-center mx-auto shadow-inner border`}>
                <AlertTriangle size={40} />
             </div>
             <div>
                <h3 className={`text-xl font-black ${isDark ? "text-white" : "text-slate-800"} font-noto`}>
                  {lang === "bn" ? "আপনি কি নিশ্চিতভাবে ডিলিট করতে চান?" : "Are you sure you want to delete?"}
                </h3>
                <p className="text-[12px] font-bold text-slate-500 dark:text-slate-400 mt-2 font-noto px-2">
                  {lang === "bn"
                    ? `"${showDeleteConfirm.class_name}" শ্রেণিটি স্থায়ীভাবে মুছে ফেলা হবে।`
                    : `"${showDeleteConfirm.class_name}" class will be permanently deleted.`}
                </p>
                <p className="text-[11px] font-bold text-red-500 dark:text-red-400 mt-2.5 bg-red-50 dark:bg-red-950/40 p-3 rounded-2xl border border-red-100 dark:border-red-900/40 font-noto leading-relaxed">
                  {showDeleteConfirm.student_count && showDeleteConfirm.student_count > 0
                    ? (lang === "bn"
                        ? `সতর্কতা: এই শ্রেণিতে বর্তমানে ${showDeleteConfirm.student_count} জন শিক্ষার্থী রয়েছে। শ্রেণিটি ডিলিট করলে এই শ্রেণির সকল শিক্ষার্থী এবং তাদের হাজিরা ও ফি-এর তথ্যও স্থায়ীভাবে মুছে যাবে!`
                        : `Warning: This class currently has ${showDeleteConfirm.student_count} students. Deleting this class will permanently delete all students in this class along with their attendance and fee records!`)
                    : (lang === "bn"
                        ? `সতর্কতা: শ্রেণিটি ডিলিট করলে এই শ্রেণির সাথে যুক্ত সকল শিক্ষার্থী এবং তাদের হাজিরা ও ফি-এর তথ্যও স্থায়ীভাবে মুছে যাবে।`
                        : `Warning: Deleting this class will also permanently delete all students linked to this class along with their attendance and fee records.`)}
                </p>
                {deleteError && (
                  <p className="text-[11px] font-bold text-red-600 dark:text-red-300 mt-2 bg-red-100/70 dark:bg-red-900/40 p-2.5 rounded-xl font-noto">
                    {deleteError}
                  </p>
                )}
             </div>
             <div className="flex flex-col gap-3 pt-2">
                <button onClick={handleDeleteClass} disabled={modalLoading} className="w-full py-5 bg-red-600 hover:bg-red-700 text-white font-black rounded-full shadow-xl shadow-red-200 dark:shadow-none active:scale-95 transition-all flex items-center justify-center text-md font-noto">
                  {modalLoading ? <Loader2 className="animate-spin" size={22} /> : (lang === "bn" ? "শ্রেণি ও শিক্ষার্থী ডিলিট করুন" : "Delete Class & Students")}
                </button>
                <button onClick={() => { setShowDeleteConfirm(null); setDeleteError(null); }} className={`w-full py-4 ${isDark ? "bg-[#1E293B] text-slate-400" : "bg-slate-50 text-slate-400"} font-black rounded-full active:scale-95 transition-all text-sm uppercase tracking-widest`}>
                  {lang === "bn" ? "বাতিল" : "Cancel"}
                </button>
             </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default Classes;
