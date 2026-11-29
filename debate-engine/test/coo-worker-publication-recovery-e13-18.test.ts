import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verifyCommittedPublicationSnapshot } from "../src/autonomous-agents/publication-recovery.js";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");

const publishedAt = "2026-11-29T06:00:00.000Z";
const publicationId = "pub-018";
const event = (event_type: string, payload: Record<string, unknown> = {}, created_at = publishedAt) =>
  ({ event_type, payload: { publicationId, ...payload }, created_at });
const completeMission = () => ({
  status: "paused", lease_token: null, lease_expires_at: null, progress_percent: 100,
  result: { publication_id: publicationId, blocked_task_count: 0, coo_review: { status: "pending", closureEligible: false } },
});
const completeEvents = () => [
  event("mission.deliverables.submitted"),
  event("mission.evidence.reviewed"),
  event("mission.awaiting_coo_validation"),
];
const partialMission = () => ({
  status: "paused", lease_token: null, lease_expires_at: null, progress_percent: 60,
  result: { publication_id: publicationId, execution_state: "partial", blocked_task_count: 1 },
});
const partialEvents = () => [
  event("mission.deliverables.submitted"),
  event("mission.evidence.reviewed"),
  event("coo.tasks.incomplete", { atomic: true }),
];

test("recovers a committed complete publication after a lost worker response", () => {
  assert.deepEqual(verifyCommittedPublicationSnapshot(completeMission(), completeEvents()), {
    complete: true, publicationId, blockedCount: 0, progressPercent: 100,
  });
});

test("recovers a committed partial publication with one correlated atomic incomplete event", () => {
  assert.deepEqual(verifyCommittedPublicationSnapshot(partialMission(), partialEvents()), {
    complete: false, publicationId, blockedCount: 1, progressPercent: 60,
  });
});

test("fails closed when publication did not commit or mission is still running", () => {
  const running = completeMission();
  running.status = "running";
  assert.equal(verifyCommittedPublicationSnapshot(running, completeEvents()), null);
});

test("fails closed when lease fencing fields are not cleared", () => {
  const activeToken = completeMission();
  activeToken.lease_token = "stale-token";
  assert.equal(verifyCommittedPublicationSnapshot(activeToken, completeEvents()), null);
  const activeExpiry = completeMission();
  activeExpiry.lease_expires_at = publishedAt;
  assert.equal(verifyCommittedPublicationSnapshot(activeExpiry, completeEvents()), null);
});

test("fails closed for missing publication ID", () => {
  const mission = completeMission();
  mission.result.publication_id = "";
  assert.equal(verifyCommittedPublicationSnapshot(mission, completeEvents()), null);
});

test("fails closed for duplicate deliverable or review events", () => {
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), [...completeEvents(), event("mission.deliverables.submitted")]), null);
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), [...completeEvents(), event("mission.evidence.reviewed")]), null);
});

test("fails closed when deliverable and review timestamps do not share the transaction stamp", () => {
  const events = completeEvents();
  events[1].created_at = "2026-11-29T06:00:01.000Z";
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), events), null);
});

test("complete recovery requires exactly one handoff at the publication timestamp", () => {
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), completeEvents().slice(0, 2)), null);
  const duplicate = [...completeEvents(), event("mission.awaiting_coo_validation")];
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), duplicate), null);
  const mismatched = completeEvents();
  mismatched[2].created_at = "2026-11-29T06:00:02.000Z";
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), mismatched), null);
});

test("partial recovery rejects missing, non-atomic, or cross-publication incomplete-task evidence", () => {
  assert.equal(verifyCommittedPublicationSnapshot(partialMission(), partialEvents().slice(0, 2)), null);
  const nonAtomic = partialEvents();
  nonAtomic[2].payload.atomic = false;
  assert.equal(verifyCommittedPublicationSnapshot(partialMission(), nonAtomic), null);
  const crossPublication = partialEvents();
  crossPublication[2].payload.publicationId = "pub-other";
  assert.equal(verifyCommittedPublicationSnapshot(partialMission(), crossPublication), null);
});

test("partial recovery rejects any correlated COO handoff", () => {
  assert.equal(verifyCommittedPublicationSnapshot(partialMission(), [...partialEvents(), event("mission.awaiting_coo_validation")]), null);
});

test("recovery is deterministic and idempotent across repeated read-only checks", () => {
  const snapshot = completeMission();
  const events = completeEvents();
  const first = verifyCommittedPublicationSnapshot(snapshot, events);
  const second = verifyCommittedPublicationSnapshot(snapshot, events);
  assert.deepEqual(second, first);
  assert.equal(events.length, 3);
});

test("recovery rejects an event page over the 500-row safety ceiling", () => {
  const noisy = [...completeEvents(), ...Array.from({ length: 498 }, (_, i) => event("unrelated.audit.event", { sequence: i })), event("unrelated.audit.event", { sequence: 499 })];
  assert.equal(noisy.length, 502);
  assert.equal(verifyCommittedPublicationSnapshot(completeMission(), noisy), null);
});

test("worker reads one row above the recovery ceiling so truncation is detectable", () => {
  assert.ok(worker.includes("&select=event_type,payload,created_at&limit=501"));
});
