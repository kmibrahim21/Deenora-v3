/**
 * Fetches all rows from a Supabase query using deterministic 1,000-row pagination
 * to prevent PostgREST's default 1,000-row cap from truncating large datasets.
 */
export async function fetchAllPaginated<T = any>(
  buildQuery: () => any,
  pageSize = 1000
): Promise<{ data: T[]; error: any }> {
  const allRows: T[] = [];
  let page = 0;

  while (true) {
    const from = page * pageSize;
    const to = (page + 1) * pageSize - 1;
    const { data, error } = await buildQuery()
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      return { data: allRows, error };
    }

    if (data && data.length > 0) {
      allRows.push(...data);
      if (data.length < pageSize) {
        break;
      }
      page++;
    } else {
      break;
    }
  }

  return { data: allRows, error: null };
}
