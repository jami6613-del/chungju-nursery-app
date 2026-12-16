type Page<T> = { data: T[] | null; count: number | null; error: unknown };

/** Stable ordering must end with the primary key. Reject incomplete or shifted results. */
export async function fetchPaged<T extends { id: string }>(
  read: (start: number, end: number) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  const changed = () => new Error("조회 중 목록이 바뀌었습니다. 다시 불러와 주세요.");
  for (;;) {
    const { data, count, error } = await read(rows.length, rows.length + 499);
    if (error) throw error;
    if (count == null || !data || (total !== undefined && count !== total)) throw changed();
    total = count;
    for (const row of data) {
      if (!row.id || seen.has(row.id)) throw changed();
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length === total) return rows;
    if (!data.length || rows.length > total) throw changed();
  }
}
