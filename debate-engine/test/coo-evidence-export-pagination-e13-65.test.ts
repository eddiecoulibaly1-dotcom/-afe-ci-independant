import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readBoundedCooEvidencePages } from "../src/coo-evidence-export-pagination.js";
type Row = { id: string };
const makeRows = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ id: "row-" + index }));
async function readFixture(count: number) {
  const fixture = makeRows(count);
  const calls: Array<{ offset: number; limit: number }> = [];
  const result = await readBoundedCooEvidencePages((offset, limit) => { calls.push({ offset, limit }); return Promise.resolve(fixture.slice(offset, offset + limit)); });
  return { result, calls };
}
test("E13.65 pagination settings reject unsafe page sizes and page counts", async () => {
  await assert.rejects(readBoundedCooEvidencePages(async () => [], { pageSize: 501 }), RangeError);
  await assert.rejects(readBoundedCooEvidencePages(async () => [], { maxPages: 11 }), RangeError);
});

test("E13.65 999 rows complete in two pages", async () => {
  const { result, calls } = await readFixture(999);
  assert.equal(result.rows.length, 999); assert.equal(result.coverageTruncated, false);
  assert.deepEqual(calls, [{ offset: 0, limit: 501 }, { offset: 500, limit: 501 }]);
});
test("E13.65 exact 1000 boundary is complete", async () => {
  const { result, calls } = await readFixture(1000);
  assert.equal(result.rows.length, 1000); assert.equal(result.coverageTruncated, false);
  assert.deepEqual(calls, [{ offset: 0, limit: 501 }, { offset: 500, limit: 501 }]);
});
test("E13.65 1001 rows are read in two stable pages", async () => {
  const { result, calls } = await readFixture(1001);
  assert.equal(result.rows.length, 1001); assert.equal(result.coverageTruncated, false);
  assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000]); assert.ok(calls.every(call => call.limit === 501));
});
test("E13.65 exact 5000-row cap is complete", async () => {
  const { result, calls } = await readFixture(5000);
  assert.equal(result.rows.length, 5000); assert.equal(result.coverageTruncated, false); assert.equal(result.pagesRead, 10);
  assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]);
});
test("E13.65 5001 rows are bounded and marked unverified", async () => {
  const { result, calls } = await readFixture(5001);
  assert.equal(result.rows.length, 5000); assert.equal(result.coverageTruncated, true); assert.equal(result.pagesRead, 10);
  assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]);
});
test("E13.65 detects pagination drift and marks coverage unverified", async () => {
  let fixture = makeRows(1001);
  const result = await readBoundedCooEvidencePages((offset, limit) => { const page = fixture.slice(offset, offset + limit); if (offset === 0) fixture = [{ id: "new-row-a" }, { id: "new-row-b" }, ...fixture]; return Promise.resolve(page); });
  assert.equal(result.coverageTruncated, true); assert.equal(result.rows.length, 500); assert.equal(result.pagesRead, 2);
});
test("E13.65 export route retains workspace/run filters, cutoff and deterministic ordering", () => {
  const platform = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  assert.match(platform, /readBoundedCooEvidencePages/);
  assert.match(platform, /created_at=lte\.\" \+ enc\(evidenceReadStartedAt\)/);
  assert.match(platform, /order=created_at\.asc,id\.asc/);
  assert.match(platform, /payload->>cooRunId=eq\.\" \+ enc\(runId\)/);
  assert.match(platform, /entity_id=eq\.\" \+ enc\(runId\)/);
  assert.match(platform, /eventRead\.coverageTruncated \|\| auditRead\.coverageTruncated/);
});
