import test from "node:test";
import assert from "node:assert/strict";
import { fetchBoundedPages } from "../src/autonomous-agents/retry-audit-scan-pagination.js";

test("E14.17: paginates until a short final page and keeps stable offsets", async () => {
  const calls: Array<{ offset: number; limit: number }> = [];
  const values = Array.from({ length: 7 }, (_, i) => i + 1);
  const result = await fetchBoundedPages(async (offset, limit) => {
    calls.push({ offset, limit });
    return values.slice(offset, offset + limit);
  }, { pageSize: 3, maxRows: 10 });

  assert.deepEqual(result, { rows: values, complete: true, truncated: false, pages: 3 });
  assert.deepEqual(calls, [{ offset: 0, limit: 3 }, { offset: 3, limit: 3 }, { offset: 6, limit: 3 }]);
});

test("E14.17: empty source is a complete scan", async () => {
  const result = await fetchBoundedPages(async () => [], { pageSize: 25, maxRows: 100 });
  assert.deepEqual(result, { rows: [], complete: true, truncated: false, pages: 1 });
});

test("E14.17: hitting the total row cap is explicitly incomplete", async () => {
  const calls: Array<{ offset: number; limit: number }> = [];
  const result = await fetchBoundedPages(async (offset, limit) => {
    calls.push({ offset, limit });
    return Array.from({ length: limit }, (_, i) => offset + i);
  }, { pageSize: 4, maxRows: 10 });

  assert.deepEqual(result, { rows: Array.from({ length: 10 }, (_, i) => i), complete: false, truncated: true, pages: 3 });
  assert.deepEqual(calls, [{ offset: 0, limit: 4 }, { offset: 4, limit: 4 }, { offset: 8, limit: 2 }]);
});

test("E14.17: rejects invalid options and malformed pages", async () => {
  await assert.rejects(() => fetchBoundedPages(async () => [], { pageSize: 0, maxRows: 1 }), /pageSize/);
  await assert.rejects(() => fetchBoundedPages(async () => [], { pageSize: 1, maxRows: 0 }), /maxRows/);
  await assert.rejects(() => fetchBoundedPages(async () => [1, 2], { pageSize: 1, maxRows: 1 }), /page response/);
});
