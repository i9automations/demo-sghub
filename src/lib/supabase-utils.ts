import { supabaseSG } from "@/lib/supabase";

const PAGE_SIZE = 1000;

/**
 * Paginated Supabase fetch (Supabase caps responses at 1000 rows). Repeats
 * `query().range(...)` until a short page is returned.
 */
export async function fetchAllRows<T>(
  query: () => ReturnType<ReturnType<typeof supabaseSG.from>["select"]>,
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await query().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = (data || []) as T[];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return all;
}
