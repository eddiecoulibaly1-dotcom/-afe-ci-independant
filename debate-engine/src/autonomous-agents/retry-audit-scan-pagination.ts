export type BoundedPageOptions = {
  pageSize: number;
  maxRows: number;
};

export type BoundedPageResult<T> = {
  rows: T[];
  complete: boolean;
  truncated: boolean;
  pages: number;
};

/**
 * Read pages using stable caller-provided ordering and offsets.
 * The scan is deliberately conservative: a full final page at maxRows is
 * reported as truncated, because the helper does not fetch beyond its safety cap.
 */
export async function fetchBoundedPages<T>(
  fetchPage: (offset: number, limit: number) => Promise<T[]>,
  options: BoundedPageOptions,
): Promise<BoundedPageResult<T>> {
  const { pageSize, maxRows } = options;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error("Invalid pageSize.");
  if (!Number.isSafeInteger(maxRows) || maxRows < 1) throw new Error("Invalid maxRows.");

  const rows: T[] = [];
  let offset = 0;
  let pages = 0;
  while (rows.length < maxRows) {
    const limit = Math.min(pageSize, maxRows - rows.length);
    const page = await fetchPage(offset, limit);
    if (!Array.isArray(page) || page.length > limit) throw new Error("Invalid page response.");
    pages++;
    rows.push(...page);
    if (page.length < limit) return { rows, complete: true, truncated: false, pages };
    offset += page.length;
  }
  return { rows, complete: false, truncated: true, pages };
}
