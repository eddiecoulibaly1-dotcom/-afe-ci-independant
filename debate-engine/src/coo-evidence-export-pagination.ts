export type BoundedEvidencePageResult<T> = { rows: T[]; coverageTruncated: boolean; pagesRead: number; };
export type BoundedEvidencePageOptions = { pageSize?: number; maxPages?: number; };
const DEFAULT_PAGE_SIZE = 500;
const DEFAULT_MAX_PAGES = 10;
/** Read a stable, ordered evidence set in bounded pages; repeated IDs indicate offset drift. */
export async function readBoundedCooEvidencePages<T extends { id?: unknown }>(
  fetchPage: (offset: number, limit: number) => Promise<T[]>,
  options: BoundedEvidencePageOptions = {},
): Promise<BoundedEvidencePageResult<T>> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > DEFAULT_PAGE_SIZE) throw new RangeError("COO evidence pageSize must be between 1 and 1000.");
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10) throw new RangeError("COO evidence maxPages must be between 1 and 10.");
  const rows: T[] = [];
  const seen = new Set<string>();
  let pagesRead = 0;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const offset = pageIndex * pageSize;
    const page = await fetchPage(offset, pageSize + 1);
    pagesRead += 1;
    if (!Array.isArray(page)) throw new TypeError("COO evidence page must be an array.");
    const hasMore = page.length > pageSize;
    for (const row of page.slice(0, pageSize)) {
      const id = typeof row?.id === "string" && row.id.length > 0 ? row.id : null;
      if (id && seen.has(id)) return { rows, coverageTruncated: true, pagesRead };
      if (id) seen.add(id);
      rows.push(row);
    }
    if (!hasMore) return { rows, coverageTruncated: false, pagesRead };
    if (pageIndex === maxPages - 1) return { rows, coverageTruncated: true, pagesRead };
  }
  return { rows, coverageTruncated: true, pagesRead };
}
