import { fetchAllPaginated } from './paginatedQuery';

export interface FetchExamAttendanceStatsParams {
  supabase: any;
  institutionId: string;
  studentIds: string[];
  classId?: string | null;
  academicYearId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  includePercentSign?: boolean;
}

export interface StudentAttendanceSummary {
  present: number;
  total: number;
  percentage: number;
  display: string;
}

const STUDENT_ID_CHUNK_SIZE = 100;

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

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

const chunkArray = <T,>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Fetches attendance records for an exam/final result using deterministic pagination
 * (avoiding PostgREST's default 1,000-row cap) and maps strictly by student_id.
 *
 * Strategy:
 * 1. Resolve the exam's academic year date bounds if academicYearId is provided.
 * 2. Pass 1: Fetch all paginated rows for the target student_ids scoped by institution_id
 *    and the exam's academic_year_id (also accepting legacy academic_year_id IS NULL rows
 *    within that year's start_date..end_date).
 * 3. Pass 2 (per-student safety fallback): For any student_id that got 0 rows in Pass 1
 *    (e.g. legacy null academic_year_id outside date bounds or year mismatch), fetch their
 *    paginated rows scoped by institution_id + student_id without date/year restriction so
 *    no student with genuine attendance records is silently excluded.
 * 4. Preserves the exact existing present/late/half_day attendance percentage formula.
 */
export async function fetchExamAttendanceStats(
  params: FetchExamAttendanceStatsParams
): Promise<Record<string, string>> {
  const {
    supabase,
    institutionId,
    studentIds,
    classId,
    academicYearId,
    includePercentSign = true,
  } = params;

  if (!supabase || !institutionId) return {};

  const uniqueStudentIds = Array.from(
    new Set((studentIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  );

  if (uniqueStudentIds.length === 0 && !classId) {
    return {};
  }

  let resolvedStartDate = params.startDate ? String(params.startDate).trim() : '';
  let resolvedEndDate = params.endDate ? String(params.endDate).trim() : '';
  const validYearId = isUuid(academicYearId) ? String(academicYearId).trim() : null;

  // Resolve academic year date bounds for the exam's own academic year when missing
  if (validYearId && (!resolvedStartDate || !resolvedEndDate)) {
    try {
      const { data: yearRow } = await supabase
        .from('academic_years')
        .select('start_date, end_date')
        .eq('id', validYearId)
        .maybeSingle();
      if (yearRow) {
        if (!resolvedStartDate && yearRow.start_date) {
          resolvedStartDate = String(yearRow.start_date).trim();
        }
        if (!resolvedEndDate && yearRow.end_date) {
          resolvedEndDate = String(yearRow.end_date).trim();
        }
      }
    } catch {
      // Optional metadata lookup; continue safely
    }
  }

  const hasDateBounds = Boolean(resolvedStartDate && resolvedEndDate);
  const rowsByStudent = new Map<string, Array<{ status?: string | null; date?: string | null }>>();
  const seenRowIds = new Set<string>();

  const addRows = (rows: any[] | null | undefined) => {
    (rows || []).forEach((row: any) => {
      const sid = row?.student_id ? String(row.student_id) : '';
      if (!sid) return;
      if (row?.id !== undefined && row?.id !== null) {
        const rid = String(row.id);
        if (seenRowIds.has(rid)) return;
        seenRowIds.add(rid);
      }
      let list = rowsByStudent.get(sid);
      if (!list) {
        list = [];
        rowsByStudent.set(sid, list);
      }
      list.push(row);
    });
  };

  const fetchChunkPaginated = async (
    idsChunk: string[] | null,
    scopeMode: 'year_and_date' | 'date_only' | 'unscoped'
  ): Promise<{ rows: any[]; missingYearColumn: boolean }> => {
    const selectCols = scopeMode === 'year_and_date'
      ? 'id, student_id, status, date, academic_year_id'
      : 'id, student_id, status, date';

    const { data, error } = await fetchAllPaginated(() => {
      let q = supabase
        .from('attendance')
        .select(selectCols)
        .eq('institution_id', institutionId);

      if (idsChunk && idsChunk.length > 0) {
        q = q.in('student_id', idsChunk);
      } else if (classId) {
        q = q.eq('class_id', classId);
      }

      if (scopeMode === 'year_and_date' && validYearId) {
        if (hasDateBounds) {
          q = q.or(
            `academic_year_id.eq.${validYearId},and(academic_year_id.is.null,date.gte.${resolvedStartDate},date.lte.${resolvedEndDate})`
          );
        } else {
          q = q.eq('academic_year_id', validYearId);
        }
      } else if (scopeMode === 'date_only' && hasDateBounds) {
        q = q.gte('date', resolvedStartDate).lte('date', resolvedEndDate);
      }

      return q;
    });

    if (error && scopeMode === 'year_and_date' && isMissingColumnError(error)) {
      return { rows: [], missingYearColumn: true };
    }

    if (error) {
      console.warn(`[examAttendanceStats] Paginated fetch (${scopeMode}) warning:`, error?.message || error);
      return { rows: data || [], missingYearColumn: false };
    }

    return { rows: data || [], missingYearColumn: false };
  };

  const idChunks: Array<string[] | null> =
    uniqueStudentIds.length > 0 ? chunkArray(uniqueStudentIds, STUDENT_ID_CHUNK_SIZE) : [null];

  const primaryMode: 'year_and_date' | 'date_only' | 'unscoped' = validYearId
    ? 'year_and_date'
    : hasDateBounds
      ? 'date_only'
      : 'unscoped';

  // Pass 1: Primary paginated fetch scoped to exam's academic year / date window
  for (const chunk of idChunks) {
    const firstPass = await fetchChunkPaginated(chunk, primaryMode);
    if (firstPass.missingYearColumn) {
      const fallbackMode = hasDateBounds ? 'date_only' : 'unscoped';
      const retryPass = await fetchChunkPaginated(chunk, fallbackMode);
      addRows(retryPass.rows);
    } else {
      addRows(firstPass.rows);
    }
  }

  // Pass 2: Per-student fallback for any target student who had 0 rows under Pass 1 filters
  if (primaryMode !== 'unscoped') {
    if (uniqueStudentIds.length > 0) {
      const missingStudentIds = uniqueStudentIds.filter((sid) => !rowsByStudent.has(sid));
      if (missingStudentIds.length > 0) {
        const missingChunks = chunkArray(missingStudentIds, STUDENT_ID_CHUNK_SIZE);
        for (const chunk of missingChunks) {
          const fallbackRes = await fetchChunkPaginated(chunk, 'unscoped');
          addRows(fallbackRes.rows);
        }
      }
    } else if (rowsByStudent.size === 0 && classId) {
      const fallbackRes = await fetchChunkPaginated(null, 'unscoped');
      addRows(fallbackRes.rows);
    }
  }

  // Aggregate strictly by student_id without altering present/absent rules
  const result: Record<string, string> = {};
  rowsByStudent.forEach((records, studentId) => {
    let present = 0;
    let total = 0;
    for (const record of records) {
      total += 1;
      const st = String(record.status || '').toLowerCase();
      if (st === 'present' || st === 'late' || st === 'half_day') {
        present += st === 'half_day' ? 0.5 : 1;
      }
    }
    if (total > 0) {
      const pct = Math.round((present / total) * 100);
      result[studentId] = includePercentSign ? `${pct}%` : String(pct);
    }
  });

  return result;
}
