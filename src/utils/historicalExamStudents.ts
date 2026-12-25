export interface ResolveExamStudentsParams {
  supabase: any;
  institutionId: string;
  classId: string;
  className?: string;
  academicYearId?: string | null;
  isActiveYear?: boolean;
  markStudentIds?: string[];
}

const CHUNK_SIZE = 150;

const isMissingColumnError = (err: any): boolean => {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || err.details || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /does not exist|schema cache|column .* not found/i.test(msg)
  );
};

const normalizeClassName = (val?: string | null): string =>
  String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');

const parseRollSortValue = (roll: any): number => {
  if (roll === null || roll === undefined || String(roll).trim() === '') {
    return Number.POSITIVE_INFINITY;
  }
  // Convert Bengali digits to ASCII before parsing
  const ascii = String(roll)
    .trim()
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  const num = Number(ascii);
  if (!Number.isNaN(num) && Number.isFinite(num)) return num;
  const extracted = parseFloat(ascii.replace(/[^0-9.-]/g, ''));
  return !Number.isNaN(extracted) && Number.isFinite(extracted)
    ? extracted
    : Number.POSITIVE_INFINITY;
};

export const isAcademicYearActive = (
  targetYearId?: string | null,
  activeYear?: { id?: string; status?: string } | null,
  configActiveYearId?: string | null
): boolean => {
  if (!targetYearId) return true;
  if (activeYear?.id && String(activeYear.id) === String(targetYearId)) {
    return !activeYear.status || activeYear.status === 'active';
  }
  if (configActiveYearId) {
    return String(configActiveYearId) === String(targetYearId);
  }
  return true;
};

const fetchPromotionLogStudentIds = async (
  supabase: any,
  institutionId: string,
  classId: string,
  resolvedClassName: string,
  academicYearId?: string | null
): Promise<string[]> => {
  const ids = new Set<string>();
  const normalizedTarget = normalizeClassName(resolvedClassName);

  try {
    // Primary promotion_logs schema: from_class (text), academic_year_from (uuid)
    let primaryQuery = supabase
      .from('promotion_logs')
      .select('student_id, from_class, academic_year_from')
      .eq('institution_id', institutionId);

    if (academicYearId) {
      primaryQuery = primaryQuery.eq('academic_year_from', academicYearId);
    }

    const { data: primaryRows, error: primaryError } = await primaryQuery;

    if (!primaryError) {
      (primaryRows || []).forEach((row: any) => {
        if (!row?.student_id) return;
        if (normalizedTarget) {
          if (normalizeClassName(row.from_class) !== normalizedTarget) return;
        }
        ids.add(String(row.student_id));
      });
      return Array.from(ids);
    }

    if (!isMissingColumnError(primaryError)) {
      console.warn('promotion_logs lookup failed:', primaryError?.message || primaryError);
      return Array.from(ids);
    }

    // Legacy promotion_logs schema fallback: from_class_id (uuid), academic_year_from_id (uuid)
    let legacyQuery = supabase
      .from('promotion_logs')
      .select('student_id, from_class_id, academic_year_from_id')
      .eq('institution_id', institutionId)
      .eq('from_class_id', classId);

    if (academicYearId) {
      legacyQuery = legacyQuery.eq('academic_year_from_id', academicYearId);
    }

    const { data: legacyRows, error: legacyError } = await legacyQuery;
    if (!legacyError) {
      (legacyRows || []).forEach((row: any) => {
        if (row?.student_id) ids.add(String(row.student_id));
      });
    } else {
      console.warn('legacy promotion_logs lookup failed:', legacyError?.message || legacyError);
    }
  } catch (err) {
    console.warn('Unexpected error querying promotion_logs:', err);
  }

  return Array.from(ids);
};

const EXAM_STUDENTS_TTL_MS = 3 * 60 * 1000; // 3 minutes
const examStudentsCache = new Map<string, { data: any[]; expiresAt: number }>();
const inFlightExamStudents = new Map<string, Promise<any[]>>();
const classNameCache = new Map<string, string>();

export function invalidateExamStudentsCache(institutionId?: string): void {
  if (!institutionId) {
    examStudentsCache.clear();
    return;
  }
  const prefix = `${institutionId}|`;
  for (const key of Array.from(examStudentsCache.keys())) {
    if (key.startsWith(prefix)) {
      examStudentsCache.delete(key);
    }
  }
}

/**
 * Resolves the roster of students belonging to a class for a given exam / academic year.
 * Includes currently assigned students AND historical students who were later promoted
 * to another class/year (discovered via mark rows and promotion_logs).
 * Every returned student has class_id / class_name / classes.class_name pinned to the
 * historical class so downloaded marksheets, tabulation sheets, and certificates print
 * the class the student actually studied in for that academic year.
 */
export const resolveExamStudents = async ({
  supabase,
  institutionId,
  classId,
  className,
  academicYearId,
  isActiveYear = true,
  markStudentIds = [],
}: ResolveExamStudentsParams): Promise<any[]> => {
  if (!supabase || !institutionId || !classId) return [];

  const sortedMarkIds = Array.from(
    new Set((markStudentIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  ).sort();
  const cacheKey = `${institutionId}|${classId}|${academicYearId || ''}|${isActiveYear ? '1' : '0'}|${sortedMarkIds.join(',')}`;

  const cached = examStudentsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const pending = inFlightExamStudents.get(cacheKey);
  if (pending) {
    return pending;
  }

  const runPromise = (async (): Promise<any[]> => {
    // 1. Ensure we know the target class name for promotion_logs matching & historical stamping
    let resolvedClassName = String(className || '').trim();
    const classCacheKey = `${institutionId}|${classId}`;
    if (!resolvedClassName && classNameCache.has(classCacheKey)) {
      resolvedClassName = classNameCache.get(classCacheKey) || '';
    }
    if (!resolvedClassName) {
      try {
        const { data: clsRow } = await supabase
          .from('classes')
          .select('class_name')
          .eq('id', classId)
          .eq('institution_id', institutionId)
          .maybeSingle();
        if (clsRow?.class_name) {
          resolvedClassName = String(clsRow.class_name).trim();
          classNameCache.set(classCacheKey, resolvedClassName);
        }
      } catch {
        // Non-fatal fallback: keep resolvedClassName empty
      }
    } else {
      classNameCache.set(classCacheKey, resolvedClassName);
    }

    // 2. Direct roster query (and promotion_logs ONLY when viewing an archived/non-active year)
    const directQueryPromise = (async () => {
      let query = supabase
        .from('students')
        .select('*')
        .eq('institution_id', institutionId)
        .eq('class_id', classId);

      if (academicYearId) {
        if (isActiveYear === false) {
          query = query.eq('academic_year_id', academicYearId);
        } else {
          query = query.or(`academic_year_id.eq.${academicYearId},academic_year_id.is.null`);
        }
      }

      if (
        isActiveYear !== false &&
        (typeof window === 'undefined' || (window as any)._hasIsActive !== false)
      ) {
        query = query.eq('is_active', true);
      }

      const { data, error } = await query;
      if (error && isMissingColumnError(error) && /is_active/i.test(String(error.message || ''))) {
        let retryQuery = supabase
          .from('students')
          .select('*')
          .eq('institution_id', institutionId)
          .eq('class_id', classId);
        if (academicYearId) {
          retryQuery =
            isActiveYear === false
              ? retryQuery.eq('academic_year_id', academicYearId)
              : retryQuery.or(`academic_year_id.eq.${academicYearId},academic_year_id.is.null`);
        }
        const retryRes = await retryQuery;
        return retryRes.data || [];
      }
      return data || [];
    })();

    // On active academic years, directStudents + markStudentIds already cover all participants;
    // skip querying promotion_logs unless viewing an archived/historical year.
    const shouldQueryPromotionLogs = isActiveYear === false;
    const promoIdsPromise = shouldQueryPromotionLogs
      ? fetchPromotionLogStudentIds(
          supabase,
          institutionId,
          classId,
          resolvedClassName,
          academicYearId
        )
      : Promise.resolve<string[]>([]);

    const [directStudents, promoStudentIds] = await Promise.all([
      directQueryPromise,
      promoIdsPromise,
    ]);

    // 3. Collect all unique students from direct query first
    const studentMap = new Map<string, any>();
    (directStudents || []).forEach((st: any) => {
      if (st?.id) {
        studentMap.set(String(st.id), st);
      }
    });

    // 4. Identify historical student IDs missing from the direct query
    const historicalIds = new Set<string>();
    sortedMarkIds.forEach((id) => {
      if (id) historicalIds.add(id);
    });
    (promoStudentIds || []).forEach((id) => {
      if (id) historicalIds.add(String(id));
    });

    const missingIds = Array.from(historicalIds).filter((id) => !studentMap.has(id));

    // 5. Fetch missing historical students in safe chunks (regardless of current class/year/is_active)
    if (missingIds.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < missingIds.length; i += CHUNK_SIZE) {
        chunks.push(missingIds.slice(i, i + CHUNK_SIZE));
      }

      const chunkResults = await Promise.all(
        chunks.map(async (chunk) => {
          const { data, error } = await supabase
            .from('students')
            .select('*')
            .eq('institution_id', institutionId)
            .in('id', chunk);
          if (error) {
            console.warn('Error fetching historical students chunk:', error?.message || error);
            return [];
          }
          return data || [];
        })
      );

      chunkResults.flat().forEach((st: any) => {
        if (st?.id && !studentMap.has(String(st.id))) {
          studentMap.set(String(st.id), st);
        }
      });
    }

    // 6. Stamp historical class info & sort by numeric roll ascending (nulls last), then student_name
    const finalStudents = Array.from(studentMap.values()).map((st: any) => {
      const stamped: any = {
        ...st,
        class_id: classId,
      };
      if (resolvedClassName) {
        stamped.class_name = resolvedClassName;
        stamped.classes = {
          ...(st.classes && typeof st.classes === 'object' ? st.classes : {}),
          class_name: resolvedClassName,
        };
      }
      return stamped;
    });

    finalStudents.sort((a, b) => {
      const rollA = parseRollSortValue(a?.roll);
      const rollB = parseRollSortValue(b?.roll);
      if (rollA !== rollB) return rollA - rollB;

      const rawRollA = String(a?.roll ?? '').trim();
      const rawRollB = String(b?.roll ?? '').trim();
      if (rawRollA !== rawRollB) {
        return rawRollA.localeCompare(rawRollB, undefined, { numeric: true });
      }

      return String(a?.student_name || '').localeCompare(String(b?.student_name || ''));
    });

    if (examStudentsCache.size > 100) {
      const oldestKey = examStudentsCache.keys().next().value;
      if (oldestKey) examStudentsCache.delete(oldestKey);
    }
    examStudentsCache.set(cacheKey, {
      data: finalStudents,
      expiresAt: Date.now() + EXAM_STUDENTS_TTL_MS,
    });

    return finalStudents;
  })();

  inFlightExamStudents.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightExamStudents.delete(cacheKey);
  }
};
