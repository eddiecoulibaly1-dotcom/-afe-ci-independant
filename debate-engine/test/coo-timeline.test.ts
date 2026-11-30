import test from "node:test";
import assert from "node:assert/strict";
import { buildCooMissionTimeline } from "../src/coo-timeline.js";

test("timeline normalizes mission, task, worker, review, retry, failure and verification events", () => {
  const events = [
    { id: "e10", mission_id: "m1", event_type: "coo.mission.human_decision", actor_type: "human", actor_id: "dg-1", created_at: "2026-11-30T10:10:00.000Z", payload: { traceId: "trace-m1", decision: "accept", reviewerVerdict: "accepted" } },
    { id: "e1", mission_id: "m1", event_type: "coo.mission.created", actor_type: "human", actor_id: "u1", created_at: "2026-11-30T09:00:00.000Z", payload: { traceId: "trace-m1", title: "M1" } },
    { id: "e2", mission_id: "m1", event_type: "coo.task.created", actor_type: "human", actor_id: "u1", created_at: "2026-11-30T09:05:00.000Z", payload: { traceId: "trace-m1", taskId: "t1", status: "todo" } },
    { id: "e3", mission_id: "m1", event_type: "coo.task.updated", actor_type: "human", actor_id: "u1", created_at: "2026-11-30T09:06:00.000Z", payload: { traceId: "trace-m1", taskId: "t1", status: "blocked", blockedReason: "Dépendance externe" } },
    { id: "e4", mission_id: "m1", event_type: "mission.retry_scheduled", actor_type: "worker", actor_id: "agent-1", created_at: "2026-11-30T09:07:00.000Z", payload: { retryAfter: 30 } },
    { id: "e5", mission_id: "m1", event_type: "mission.failed", actor_type: "worker", actor_id: "agent-1", created_at: "2026-11-30T09:08:00.000Z", payload: { error: "Provider timeout" } },
    { id: "e6", mission_id: "m1", event_type: "mission.deliverables.submitted", actor_type: "worker", actor_id: "agent-1", created_at: "2026-11-30T09:09:00.000Z", payload: { summary: "Livrables" } },
    { id: "e7", mission_id: "m1", event_type: "mission.evidence.reviewed", actor_type: "agent", actor_id: "reviewer", created_at: "2026-11-30T09:10:00.000Z", payload: { verdict: "accepted" } },
    { id: "e8", mission_id: "m1", event_type: "mission.awaiting_coo_validation", actor_type: "worker", actor_id: "agent-1", created_at: "2026-11-30T09:11:00.000Z", payload: {} },
    { id: "e9", mission_id: "m1", event_type: "coo.mission.accepted", actor_type: "human", actor_id: "dg-1", created_at: "2026-11-30T09:12:00.000Z", payload: {} }
  ];
  const timeline = buildCooMissionTimeline(events, "m1", "trace-m1");
  assert.deepEqual(timeline.map(e => e.eventId), ["e1","e2","e3","e4","e5","e6","e7","e8","e9","e10"]);
  assert.deepEqual(timeline.map(e => e.state), ["planned","assigned","blocked","retrying","failed","submitted","reviewed","awaiting_validation","verified","verified"]);
  assert.equal(timeline.every(e => e.traceId === "trace-m1"), true);
  assert.equal(timeline[0].traceIdSource, "event");
  assert.equal(timeline[2].reason, "Dépendance externe");
  assert.equal(timeline[4].reason, "Provider timeout");
  assert.equal(timeline[9].actor, "human · dg-1");
});

test("legacy mission events receive stable fallback correlation and unknown types remain visible", () => {
  const timeline = buildCooMissionTimeline([
    { id: "legacy", mission_id: "old-m", event_type: "custom.legacy", actor_type: "system", created_at: "2026-11-30T10:00:00Z", payload: {} },
    { id: "trace-override", mission_id: "old-m", event_type: "coo.mission.updated", created_at: "2026-11-30T10:01:00Z", payload: { traceId: "event-trace", progressPercent: 30 } }
  ], "old-m");
  assert.equal(timeline[0].traceId, "mission:old-m");
  assert.equal(timeline[0].traceIdSource, "legacy");
  assert.equal(timeline[0].state, "event");
  assert.equal(timeline[1].traceId, "event-trace");
  assert.equal(timeline[1].traceIdSource, "event");
  assert.equal(timeline[1].state, "progress");
});
