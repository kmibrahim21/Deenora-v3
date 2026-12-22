import { supabase } from '../supabase';
import { Class } from '../types';

export interface FetchStudentsForAcademicYearParams {
  institutionId: string;
  targetYear?: { id?: string; status?: string; year_name?: string } | null;
  isArchivedYear?: boolean;
  classes?: Class[];
  selectFields?: string;
  classId?: string | null;
  includeInactive?: boolean;
}

const CHUNK_SIZE = 200;

const normalizeClassName = (val?: string | null): string =>
  String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');

const parseRollSortValue = (roll: any): number => {
  if (roll === null || roll === undefined || String(roll).trim() === '') {
    return Number.POSITIVE_INFINITY;
  }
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

const sortStudentsByRoll = (list: any[]): any[] => {
  return [...list].sort((a, b) => {
    const rA = parseRollSortValue(a?.roll);
    const rB = parseRollSortValue(b?.roll);
    if (rA !== rB) return rA - rB;
    const rawA = String(a?.roll ?? '').trim();
    const rawB = String(b?.roll ?? '').trim();
    if (rawA !== rawB) return rawA.localeCompare(rawB, undefined, { numeric: true });
    return String(a?.student_name || '').localeCompare(String(b?.student_name || ''));
  });
};

/**
 * Fetches the students belonging to a given academic year.
 * - For the active/current year: uses the fast existing direct query with zero promotion_logs overhead.
 * - For an archived academic year: merges students directly assigned to that year with promoted
 *   students reconstructed IN-MEMORY from `promotion_logs` (mapped back to their earliest `from_class`).
 * NEVER writes back to Supabase.
 */
export const fetchStudentsForAcademicYear = async ({
  institutionId,
  targetYear,
  isArchivedYear = false,
  classes = [],
  selectFields = '*',
  classId = null,
  includeInactive = false,
}: FetchStudentsForAcademicYearParams): Promise<any[]> => {
  if (!institutionId) return [];

  const targetYearId = targetYear?.id ? String(targetYear.id) : null;
  const shouldReconstructArchived = Boolean(isArchivedYear && targetYearId);

  // Fast path: active / current academic year
  if (!shouldReconstructArchived) {
    let query = supabase
      .from('students')
      .select(selectFields)
      .eq('institution_id', institutionId);

    if (classId) {
      query = query.eq('class_id', classId);
    }
    if (targetYearId) {
      query = query.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
    }
    if (
      !includeInactive &&
      (typeof window === 'undefined' || (window as any)._hasIsActive !== false)
    ) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error && isMissingColumnError(error) && /is_active/i.test(String(error.message || ''))) {
      let retry = supabase
        .from('students')
        .select(selectFields)
        .eq('institution_id', institutionId);
      if (classId) retry = retry.eq('class_id', classId);
      if (targetYearId) retry = retry.or(`academic_year_id.eq.${targetYearId},academic_year_id.is.null`);
      const retryRes = await retry;
      return sortStudentsByRoll(retryRes.data || []);
    }
    if (error) {
      console.warn('[fetchStudentsForAcademicYear] active query error:', error.message || error);
      return [];
    }
    return sortStudentsByRoll(data || []);
  }

  // Archived academic year reconstruction path
  let classList: Class[] = classes;
  if (!classList || classList.length === 0) {
    try {
      const { data: clsData } = await supabase
        .from('classes')
        .select('*')
        .eq('institution_id', institutionId);
      if (clsData) classList = clsData as Class[];
    } catch {
      classList = [];
    }
  }

  const classById = new Map<string, Class>();
  const classByNormalizedName = new Map<string, Class>();
  (classList || []).forEach((c) => {
    if (c?.id) classById.set(String(c.id), c);
    const norm = normalizeClassName(c?.class_name);
    if (norm && !classByNormalizedName.has(norm)) {
      classByNormalizedName.set(norm, c);
    }
  });

  // 1. Direct students assigned to targetYear.id + 2. promotion_logs for academic_year_from = targetYear.id
  const directPromise = (async () => {
    let q = supabase
      .from('students')
      .select(selectFields)
      .eq('institution_id', institutionId)
      .eq('academic_year_id', targetYearId!);
    if (classId) {
      q = q.eq('class_id', classId);
    }
    const { data, error } = await q;
    if (error) {
      console.warn('[fetchStudentsForAcademicYear] archived direct query error:', error.message || error);
      return [];
    }
    return data || [];
  })();

  const promoLogsPromise = (async () => {
    try {
      const { data: primaryRows, error: primaryErr } = await supabase
        .from('promotion_logs')
        .select('student_id, from_class, to_class, executed_at')
        .eq('institution_id', institutionId)
        .eq('academic_year_from', targetYearId!)
        .order('executed_at', { ascending: true });

      if (!primaryErr) {
        return (primaryRows || []).map((r: any) => ({
          student_id: String(r.student_id || ''),
          from_class: String(r.from_class || '').trim(),
          to_class: String(r.to_class || '').trim(),
          from_class_id: null as string | null,
          executed_at: r.executed_at || '',
        }));
      }

      if (!isMissingColumnError(primaryErr)) {
        console.warn('[fetchStudentsForAcademicYear] promotion_logs error:', primaryErr.message || primaryErr);
        return [];
      }

      // Legacy schema fallback
      const { data: legacyRows, error: legacyErr } = await supabase
        .from('promotion_logs')
        .select('student_id, from_class_id, to_class_id, created_at')
        .eq('institution_id', institutionId)
        .eq('academic_year_from_id', targetYearId!)
        .order('created_at', { ascending: true });

      if (legacyErr) {
        console.warn('[fetchStudentsForAcademicYear] legacy promotion_logs error:', legacyErr.message || legacyErr);
        return [];
      }

      return (legacyRows || []).map((r: any) => {
        const fromCls = r.from_class_id ? classById.get(String(r.from_class_id)) : undefined;
        const toCls = r.to_class_id ? classById.get(String(r.to_class_id)) : undefined;
        return {
          student_id: String(r.student_id || ''),
          from_class: fromCls?.class_name || '',
          to_class: toCls?.class_name || '',
          from_class_id: r.from_class_id ? String(r.from_class_id) : null,
          executed_at: r.created_at || '',
        };
      });
    } catch (err) {
      console.warn('[fetchStudentsForAcademicYear] unexpected promotion_logs error:', err);
      return [];
    }
  })();

  const [directStudents, rawPromoLogs] = await Promise.all([directPromise, promoLogsPromise]);

  // 3. Deduplicate promotion_logs per student_id keeping EARLIEST from_class in that promotion cycle
  const earliestLogByStudent = new Map<
    string,
    { student_id: string; from_class: string; to_class: string; from_class_id: string | null; executed_at: string }
  >();
  rawPromoLogs.forEach((log) => {
    if (!log.student_id) return;
    const existing = earliestLogByStudent.get(log.student_id);
    if (!existing) {
      earliestLogByStudent.set(log.student_id, log);
      return;
    }
    const existingTime = existing.executed_at ? Date.parse(existing.executed_at) : Number.POSITIVE_INFINITY;
    const currentTime = log.executed_at ? Date.parse(log.executed_at) : Number.POSITIVE_INFINITY;
    if (currentTime < existingTime) {
      earliestLogByStudent.set(log.student_id, log);
    }
  });

  // 4. Filter promo logs if caller requested a specific classId
  const targetClassObj = classId ? classById.get(String(classId)) : undefined;
  const targetClassNorm = normalizeClassName(targetClassObj?.class_name);

  const studentMap = new Map<string, any>();
  (directStudents || []).forEach((st: any) => {
    if (st?.id) studentMap.set(String(st.id), st);
  });

  const missingPromoIds: string[] = [];
  earliestLogByStudent.forEach((log, stId) => {
    if (studentMap.has(stId)) return;
    if (classId) {
      const matchedCls =
        (log.from_class_id ? classById.get(log.from_class_id) : undefined) ||
        classByNormalizedName.get(normalizeClassName(log.from_class));
      const idMatches = matchedCls && String(matchedCls.id) === String(classId);
      const nameMatches = Boolean(targetClassNorm && normalizeClassName(log.from_class) === targetClassNorm);
      if (!idMatches && !nameMatches) return;
    }
    missingPromoIds.push(stId);
  });

  // 5. Fetch missing promoted students in safe chunks of 200
  if (missingPromoIds.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < missingPromoIds.length; i += CHUNK_SIZE) {
      chunks.push(missingPromoIds.slice(i, i + CHUNK_SIZE));
    }

    const fetchedChunks = await Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await supabase
          .from('students')
          .select(selectFields)
          .eq('institution_id', institutionId)
          .in('id', chunk);
        if (error) {
          console.warn('[fetchStudentsForAcademicYear] chunk fetch error:', error.message || error);
          return [];
        }
        return data || [];
      })
    );

    // 6. Clone in-memory student records mapped back to historical from_class
    fetchedChunks.flat().forEach((st: any) => {
      if (!st?.id) return;
      const stId = String(st.id);
      if (studentMap.has(stId)) return;
      const log = earliestLogByStudent.get(stId);
      if (!log) return;

      const matchedClass =
        (log.from_class_id ? classById.get(log.from_class_id) : undefined) ||
        classByNormalizedName.get(normalizeClassName(log.from_class));

      const cloned: any = {
        ...st,
        class_id: matchedClass?.id || (classId ? classId : st.class_id),
        classes: {
          ...(st.classes && typeof st.classes === 'object' ? st.classes : {}),
          class_name: matchedClass?.class_name || log.from_class,
        },
        is_promoted_from_archived_year: true,
        promoted_to_class_name: log.to_class,
      };
      studentMap.set(stId, cloned);
    });
  }

  // 7. Merge & sort cleanly by roll ascending
  return sortStudentsByRoll(Array.from(studentMap.values()));
};
