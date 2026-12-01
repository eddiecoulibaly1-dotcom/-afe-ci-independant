import test from "node:test";
import assert from "node:assert/strict";
import { scanRetryTransitionAuditGaps, type RetryAuditPageFetcher } from "../src/autonomous-agents/retry-audit-scan.js";

const workspaceId = "workspace-test";
const missionId = "mission-test";
const plannedRunAfter = "2026-11-30T15:01:00.000Z";

function makeIntent(transitionId: string) {
  return {
    id: "intent-" + transitionId,
    workspace_id: workspaceId,
    mission_id: missionId,
    created_at: "2026-11-30T15:00:00.000Z",
    payload: {
      transitionId,
      attempt: 3,
      maxAttempts: 5,
      plannedStatus: "queued",
      plannedRunAfter,
      failureCode: "TIMEOUT",
      finalEventType: "mission.retry_scheduled",
      retryable: true,
    },
  };
}

const missionState = [{
  id: missionId,
  workspace_id: workspaceId,
  status: "queued",
  attempt_count: 3,
  failure_code: "TIMEOUT",
  run_after: plannedRunAfter,
}];

function fakeFetcher(rows: {
  intents: any[];
  related_events: any[];
  missions: any[];
}, onCall?: (source: string, offset: number, limit: number, path: string) => void): RetryAuditPageFetcher {
  return async (_path, offset, limit, source) => {
    onCall?.(source, offset, limit, _path);
    return rows[source].slice(offset, offset + limit);
  };
}
function parseInFilter(path: string, field: string): string[] | null {
  const match = path.match(new RegExp(field + "=in\\.\\(([^)]*)\\)"));
  return match ? match[1].split(",").map(decodeURIComponent) : null;
}


test("E14.19: scanner is directly testable and paginates injected page sources", async () => {
  const intents = [makeIntent("transition-1"), makeIntent("transition-2"), makeIntent("transition-3")];
  const calls: Array<{ source: string; offset: number; limit: number }> = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents, related_events: [], missions: missionState }, (source, offset, limit) => calls.push({ source, offset, limit })),
    { now: new Date("2026-11-30T15:00:00.000Z"), pageSizes: { intents: 2 }, maxRows: { intents: 5 } },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 3);
  assert.deepEqual(calls.slice(0, 2), [
    { source: "intents", offset: 0, limit: 2 },
    { source: "intents", offset: 2, limit: 2 },
  ]);
  assert.equal(result.queryStats.bySource.intents, 2);
  assert.equal(result.queryStats.bySource.related_events, 1);
  assert.equal(result.queryStats.bySource.missions, 1);
  assert.equal(result.queryStats.total, 4);
  assert.ok(result.durationMs >= 0);
});

test("E14.19: matching final retry audit event suppresses an audit-gap finding", async () => {
  const intent = makeIntent("transition-final");
  const finalEvent = {
    id: "final-1",
    workspace_id: workspaceId,
    mission_id: missionId,
    event_type: "mission.retry_scheduled",
    payload: { transitionId: "transition-final" },
  };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [intent], related_events: [finalEvent], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 0);
});

test("E14.19: missing final audit event remains a finding when mission state confirms commit", async () => {
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-gap")], related_events: [], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].transitionId, "transition-gap");
  assert.equal(result.findings[0].state, "committed");
});

test("E14.19: upstream page failure suppresses all findings and exposes only a fixed code", async () => {
  const fetcher: RetryAuditPageFetcher = async (_path, _offset, _limit, source) => {
    if (source === "related_events") throw new Error("sensitive upstream detail");
    if (source === "intents") return [makeIntent("transition-error")];
    return missionState;
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, { now: new Date("2026-11-30T15:00:00.000Z") });
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["related_events"]);
  assert.equal(result.failureCode, "query_failed");
  assert.equal(result.findings.length, 0);
  assert.equal(result.queryStats.total, 2);
});

test("E14.19: query-budget exhaustion across sources fails closed and stops the fetcher", async () => {
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-budget")], related_events: [], missions: missionState }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z"), queryBudgetLimit: 2 },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["missions"]);
  assert.equal(result.failureCode, "query_budget_exhausted");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", "related_events"]);
  assert.deepEqual(result.queryStats.bySource, { intents: 1, related_events: 1, missions: 0 });
});


test("E14.20: exact intent row cap suppresses findings and marks scan incomplete", async () => {
  const intents = Array.from({ length: 250 }, (_, index) => makeIntent("tx-intent-cap-" + index));
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents, related_events: [], missions: missionState }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["intents"]);
  assert.equal(result.failureCode, "row_limit_reached");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", "intents", "intents", "intents", "intents"]);
  assert.equal(result.queryStats.bySource.intents, 5);
});

test("E14.20: exact related-event row cap suppresses findings before mission reads", async () => {
  const relatedEvents = Array.from({ length: 1000 }, (_, index) => ({
    id: "event-" + index,
    workspace_id: workspaceId,
    mission_id: missionId,
    event_type: "mission.retry_scheduled",
    payload: { transitionId: "tx-related-cap-" + index },
  }));
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("tx-related-cap")], related_events: relatedEvents, missions: missionState }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["related_events"]);
  assert.equal(result.failureCode, "row_limit_reached");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", ...Array(10).fill("related_events")]);
  assert.equal(result.queryStats.bySource.related_events, 10);
  assert.equal(result.queryStats.total, 11);
});

test("E14.20: exact mission row cap suppresses findings after bounded related-event read", async () => {
  const missions = Array.from({ length: 500 }, (_, index) => ({ ...missionState[0], id: missionId + "-" + index }));
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("tx-mission-cap")], related_events: [], missions }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["missions"]);
  assert.equal(result.failureCode, "row_limit_reached");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", "related_events", ...Array(5).fill("missions")]);
  assert.equal(result.queryStats.bySource.missions, 5);
  assert.equal(result.queryStats.total, 7);
});


test("E14.21: duplicate intent evidence with one transition ID produces a single finding", async () => {
  const intents = [makeIntent("transition-duplicate"), makeIntent("transition-duplicate")];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents, related_events: [], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].transitionId, "transition-duplicate");
});

test("E14.21: final audit event from another workspace cannot suppress an in-scope finding", async () => {
  const intent = makeIntent("tx-cross-workspace-event");
  const foreignFinalEvent = {
    id: "foreign-final",
    workspace_id: "workspace-other",
    mission_id: missionId,
    event_type: "mission.retry_scheduled",
    payload: { transitionId: "tx-cross-workspace-event" },
  };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [intent], related_events: [foreignFinalEvent], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].state, "committed");
});

test("E14.21: mission state from another workspace cannot confirm a retry transition", async () => {
  const foreignMission = { ...missionState[0], workspace_id: "workspace-other" };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("tx-cross-workspace-mission")], related_events: [], missions: [foreignMission] }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].state, "diverged");
  assert.equal(result.findings[0].observedStatus, "missing");
});


test("E14.22: malformed retry intent evidence fails closed before related-source reads", async () => {
  const valid = makeIntent("transition-malformed");
  const malformedCases: Array<{ name: string; rows: any[] }> = [
    { name: "missing workspace scope", rows: [{ ...valid, workspace_id: "" }] },
    { name: "payload is not an object", rows: [{ ...valid, payload: null }] },
    { name: "transition ID is absent", rows: [{ ...valid, payload: { ...valid.payload, transitionId: "" } }] },
    { name: "timestamp is invalid", rows: [{ ...valid, payload: { ...valid.payload, plannedRunAfter: "not-a-date" } }] },
    { name: "queued transition has retryable false", rows: [{ ...valid, payload: { ...valid.payload, retryable: false } }] },
  ];
  for (const scenario of malformedCases) {
    const calls: string[] = [];
    const result = await scanRetryTransitionAuditGaps(
      fakeFetcher({ intents: scenario.rows, related_events: [], missions: missionState }, source => calls.push(source)),
      { now: new Date("2026-11-30T15:00:00.000Z") },
    );
    assert.equal(result.incomplete, true, scenario.name);
    assert.deepEqual(result.sources, ["intents"], scenario.name);
    assert.equal(result.failureCode, "invalid_evidence", scenario.name);
    assert.equal(result.findings.length, 0, scenario.name);
    assert.deepEqual(calls, ["intents"], scenario.name);
  }
});

test("E14.22: conflicting duplicate transition IDs fail closed instead of deduplicating", async () => {
  const first = makeIntent("transition-conflict");
  const second = { ...makeIntent("transition-conflict"), workspace_id: "workspace-other" };
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [first, second], related_events: [], missions: missionState }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["intents"]);
  assert.equal(result.failureCode, "invalid_evidence");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents"]);
});


test("E14.22: valid terminal retry evidence is accepted and reconciled", async () => {
  const terminalIntent = makeIntent("transition-terminal");
  terminalIntent.payload.attempt = 5;
  terminalIntent.payload.maxAttempts = 5;
  terminalIntent.payload.plannedStatus = "failed";
  terminalIntent.payload.plannedRunAfter = "2026-11-30T14:59:00.000Z";
  terminalIntent.payload.finalEventType = "mission.failed";
  const terminalMission = [{
    id: missionId,
    workspace_id: workspaceId,
    status: "failed",
    attempt_count: 5,
    failure_code: "TIMEOUT",
    run_after: terminalIntent.payload.plannedRunAfter,
  }];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [terminalIntent], related_events: [], missions: terminalMission }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.failureCode, null);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].state, "committed");
  assert.equal(result.findings[0].plannedStatus, "failed");
});


test("E14.23: malformed related-event rows fail closed before mission reads", async () => {
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-event-invalid")], related_events: [null], missions: missionState }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["related_events"]);
  assert.equal(result.failureCode, "invalid_evidence");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", "related_events"]);
});

test("E14.23: related-event payload must be an object", async () => {
  const malformedEvent = {
    id: "event-malformed",
    workspace_id: workspaceId,
    mission_id: missionId,
    event_type: "mission.retry_scheduled",
    payload: "invalid",
  };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-event-payload")], related_events: [malformedEvent], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["related_events"]);
  assert.equal(result.failureCode, "invalid_evidence");
  assert.equal(result.findings.length, 0);
});

test("E14.23: malformed mission-state row fails closed instead of throwing", async () => {
  const calls: string[] = [];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-mission-invalid")], related_events: [], missions: [null] }, source => calls.push(source)),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["missions"]);
  assert.equal(result.failureCode, "invalid_evidence");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(calls, ["intents", "related_events", "missions"]);
});

test("E14.23: contradictory duplicate mission-state rows fail closed", async () => {
  const contradictory = [
    missionState[0],
    { ...missionState[0], status: "failed", attempt_count: 5 },
  ];
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [makeIntent("transition-mission-conflict")], related_events: [], missions: contradictory }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.sources, ["missions"]);
  assert.equal(result.failureCode, "invalid_evidence");
  assert.equal(result.findings.length, 0);
});


test("E14.24: scanner requests remain workspace and mission scoped with minimal selected fields", async () => {
  const secondIntent = {
    ...makeIntent("transition-scope-2"),
    mission_id: "mission-test-2",
  };
  const secondMission = {
    ...missionState[0],
    id: "mission-test-2",
  };
  const paths: Record<string, string[]> = { intents: [], related_events: [], missions: [] };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher(
      { intents: [makeIntent("transition-scope-1"), secondIntent], related_events: [], missions: [missionState[0], secondMission] },
      (source, _offset, _limit, path) => paths[source].push(path),
    ),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 2);
  assert.equal(paths.intents.length, 1);
  assert.equal(paths.related_events.length, 1);
  assert.equal(paths.missions.length, 1);

  const intentPath = paths.intents[0];
  assert.match(intentPath, /workspace_id/);
  assert.match(intentPath, /mission_id/);
  assert.match(intentPath, /created_at=gte/);
  assert.match(intentPath, /created_at=lte/);
  assert.match(intentPath, /order=created_at\.desc,id\.desc/);
  assert.match(intentPath, /select=id,workspace_id,mission_id,created_at,payload/);
  assert.doesNotMatch(intentPath, /lease_token|failure_message|secret/);

  const relatedPath = paths.related_events[0];
  assert.match(relatedPath, /mission_id=in\.\(mission-test,mission-test-2\)/);
  assert.match(relatedPath, /workspace_id=in\.\(workspace-test\)/);
  assert.match(relatedPath, /created_at=lte/);
  assert.match(relatedPath, /order=created_at\.asc,id\.asc/);
  assert.match(relatedPath, /select=id,workspace_id,mission_id,event_type,payload/);
  assert.doesNotMatch(relatedPath, /lease_token|failure_message|secret/);

  const missionPath = paths.missions[0];
  assert.match(missionPath, /id=in\.\(mission-test,mission-test-2\)/);
  assert.match(missionPath, /workspace_id=in\.\(workspace-test\)/);
  assert.match(missionPath, /order=id\.asc/);
  assert.match(missionPath, /select=id,workspace_id,status,attempt_count,failure_code,run_after/);
  assert.doesNotMatch(missionPath, /lease_token|failure_message|secret/);
});


test("E14.25: multi-workspace matrix stays paired and bounded across workspace chunks", async () => {
  const workspaces = Array.from({ length: 51 }, (_, i) => "workspace-matrix-" + String(i).padStart(3, "0"));
  const missionIds = Array.from({ length: 51 }, (_, i) => "mission-matrix-" + String(i).padStart(3, "0"));
  const intents = workspaces.map((workspace, i) => ({
    ...makeIntent("transition-matrix-" + i),
    id: "intent-matrix-" + i,
    workspace_id: workspace,
    mission_id: missionIds[i],
  }));
  const missions = workspaces.map((workspace, i) => ({
    ...missionState[0],
    workspace_id: workspace,
    id: missionIds[i],
  }));
  const relatedEvents = [{
    id: "event-matrix-final-017",
    workspace_id: workspaces[17],
    mission_id: missionIds[17],
    event_type: "mission.retry_scheduled",
    payload: { transitionId: "transition-matrix-17" },
  }];
  const paths: Record<string, string[]> = { intents: [], related_events: [], missions: [] };
  const rows: Record<string, any[]> = { intents, related_events: relatedEvents, missions };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    paths[source].push(path);
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 8,
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.failureCode, null);
  assert.equal(result.findings.length, 50);
  assert.deepEqual(result.queryStats.bySource, { intents: 2, related_events: 2, missions: 2 });
  assert.equal(result.queryStats.total, 6);
  assert.equal(paths.related_events.length, 2);
  assert.equal(paths.missions.length, 2);
  for (let groupIndex = 0; groupIndex < 2; groupIndex++) {
    const start = groupIndex * 50;
    const expectedWorkspace = workspaces.slice(start, start + 50);
    const expectedMission = missionIds.slice(start, start + 50);
    const eventWorkspace = parseInFilter(paths.related_events[groupIndex], "workspace_id");
    const eventMission = parseInFilter(paths.related_events[groupIndex], "mission_id");
    const stateWorkspace = parseInFilter(paths.missions[groupIndex], "workspace_id");
    const stateMission = parseInFilter(paths.missions[groupIndex], "id");
    assert.deepEqual(eventWorkspace, expectedWorkspace);
    assert.deepEqual(eventMission, expectedMission);
    assert.deepEqual(stateWorkspace, expectedWorkspace);
    assert.deepEqual(stateMission, expectedMission);
  }
});

test("E14.25: mission fan-out is chunked within one workspace without cross-scope empty queries", async () => {
  const missionIds = Array.from({ length: 51 }, (_, i) => "mission-single-workspace-" + String(i).padStart(3, "0"));
  const intents = missionIds.map((id, i) => ({
    ...makeIntent("transition-single-workspace-" + i),
    id: "intent-single-workspace-" + i,
    mission_id: id,
  }));
  const missions = missionIds.map(id => ({ ...missionState[0], id }));
  const paths: Record<string, string[]> = { intents: [], related_events: [], missions: [] };
  const rows: Record<string, any[]> = { intents, related_events: [] as any[], missions };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    paths[source].push(path);
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 6,
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.findings.length, 51);
  assert.deepEqual(result.queryStats.bySource, { intents: 2, related_events: 2, missions: 2 });
  assert.equal(result.queryStats.total, 6);
  assert.equal(paths.related_events.length, 2);
  assert.equal(paths.missions.length, 2);
  assert.deepEqual(parseInFilter(paths.related_events[0], "workspace_id"), [workspaceId]);
  assert.deepEqual(parseInFilter(paths.related_events[1], "workspace_id"), [workspaceId]);
  assert.deepEqual(parseInFilter(paths.related_events[0], "mission_id"), missionIds.slice(0, 50));
  assert.deepEqual(parseInFilter(paths.related_events[1], "mission_id"), missionIds.slice(50));
  assert.deepEqual(parseInFilter(paths.missions[0], "id"), missionIds.slice(0, 50));
  assert.deepEqual(parseInFilter(paths.missions[1], "id"), missionIds.slice(50));
});


test("E14.26: worst-case workspace fan-out fits a deterministic 24-query budget", async () => {
  const workspaces = Array.from({ length: 249 }, (_, i) => "workspace-budget-" + String(i).padStart(3, "0"));
  const missionIds = Array.from({ length: 249 }, (_, i) => "mission-budget-" + String(i).padStart(3, "0"));
  const intents = workspaces.map((workspace, i) => ({
    ...makeIntent("transition-budget-matrix-" + i),
    id: "intent-budget-matrix-" + i,
    workspace_id: workspace,
    mission_id: missionIds[i],
  }));
  const missions = workspaces.map((workspace, i) => ({
    ...missionState[0],
    workspace_id: workspace,
    id: missionIds[i],
  }));
  const relatedEvents = workspaces.flatMap((workspace, i) =>
    Array.from({ length: 4 }, (_, eventIndex) => ({
      id: "event-budget-" + i + "-" + eventIndex,
      workspace_id: workspace,
      mission_id: missionIds[i],
      event_type: "mission.retry_scheduled",
      payload: { transitionId: eventIndex === 0 ? "transition-budget-matrix-" + i : "transition-budget-unrelated-" + i + "-" + eventIndex },
    })),
  );
  const rows: Record<string, any[]> = { intents, related_events: relatedEvents, missions };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 24,
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.failureCode, null);
  assert.equal(result.findings.length, 0);
  assert.deepEqual(result.queryStats.bySource, { intents: 5, related_events: 14, missions: 5 });
  assert.equal(result.queryStats.total, 24);
});

test("E14.27: deterministic multi-workspace scope matrix preserves pairing across pagination boundaries", async () => {
  const workspaces = Array.from({ length: 101 }, (_, i) => "workspace-property-" + String(i).padStart(3, "0"));
  const intents: any[] = [];
  const relatedEvents: any[] = [];
  const missions: any[] = [];
  const expectedGroups: Array<{ workspaces: string[]; missions: string[][] }> = [];

  let nextMission = 0;
  for (let workspaceIndex = 0; workspaceIndex < 101; workspaceIndex++) {
    const missionCount = workspaceIndex < 50 ? 3 : workspaceIndex < 100 ? 1 : 3;
    const scopedMissionIds: string[] = [];
    for (let j = 0; j < missionCount; j++) {
      const mission = "mission-property-" + String(nextMission).padStart(3, "0");
      const transition = "transition-property-" + String(nextMission).padStart(3, "0");
      const intent = {
        ...makeIntent(transition),
        id: "intent-property-" + String(nextMission).padStart(3, "0"),
        workspace_id: workspaces[workspaceIndex],
        mission_id: mission,
      };
      intents.push(intent);
      scopedMissionIds.push(mission);
      relatedEvents.push({
        id: "event-property-" + String(nextMission).padStart(3, "0"),
        workspace_id: workspaces[workspaceIndex],
        mission_id: mission,
        event_type: "mission.retry_scheduled",
        payload: { transitionId: transition },
      });
      missions.push({
        id: mission,
        workspace_id: workspaces[workspaceIndex],
        status: "queued",
        attempt_count: 3,
        failure_code: "TIMEOUT",
        run_after: plannedRunAfter,
      });
      nextMission++;
    }
  }

  for (const workspaceChunk of [workspaces.slice(0, 50), workspaces.slice(50, 100), workspaces.slice(100)]) {
    const scopedIds = intents.filter(row => workspaceChunk.includes(row.workspace_id)).map(row => row.mission_id);
    expectedGroups.push({ workspaces: workspaceChunk, missions: Array.from({ length: Math.ceil(scopedIds.length / 50) }, (_, i) => scopedIds.slice(i * 50, (i + 1) * 50)) });
  }

  const paths: Record<string, string[]> = { intents: [], related_events: [], missions: [] };
  const rows: Record<string, any[]> = { intents, related_events: relatedEvents, missions };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    paths[source].push(path);
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };

  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 15,
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.failureCode, null);
  assert.equal(result.findings.length, 0);
  assert.deepEqual(result.queryStats.bySource, { intents: 5, related_events: 5, missions: 5 });
  assert.equal(result.queryStats.total, 15);

  const expectedPaths = expectedGroups.flatMap(group =>
    group.missions.map(missionChunk => ({ workspace: group.workspaces, mission: missionChunk })),
  );
  assert.equal(paths.related_events.length, expectedPaths.length);
  assert.equal(paths.missions.length, expectedPaths.length);
  for (let i = 0; i < expectedPaths.length; i++) {
    const expected = expectedPaths[i];
    assert.deepEqual(parseInFilter(paths.related_events[i], "workspace_id"), expected.workspace);
    assert.deepEqual(parseInFilter(paths.related_events[i], "mission_id"), expected.mission);
    assert.deepEqual(parseInFilter(paths.missions[i], "workspace_id"), expected.workspace);
    assert.deepEqual(parseInFilter(paths.missions[i], "id"), expected.mission);
  }
});

function makeScopeFailureFixture() {
  const workspaces = Array.from({ length: 101 }, (_, i) => "workspace-failure-" + String(i).padStart(3, "0"));
  const intents: any[] = [];
  const related_events: any[] = [];
  const missions: any[] = [];
  for (let i = 0; i < workspaces.length; i++) {
    const mission = "mission-failure-" + String(i).padStart(3, "0");
    const transition = "transition-failure-" + String(i).padStart(3, "0");
    intents.push({
      ...makeIntent(transition),
      id: "intent-failure-" + String(i).padStart(3, "0"),
      workspace_id: workspaces[i],
      mission_id: mission,
    });
    if (i < 20) related_events.push({
      id: "event-failure-" + String(i).padStart(3, "0"),
      workspace_id: workspaces[i],
      mission_id: mission,
      event_type: "mission.retry_scheduled",
      payload: { transitionId: transition },
    });
    missions.push({
      id: mission,
      workspace_id: workspaces[i],
      status: "queued",
      attempt_count: 3,
      failure_code: "TIMEOUT",
      run_after: plannedRunAfter,
    });
  }
  return { intents, related_events, missions };
}

test("E14.28: related-event source failure in later workspace chunk suppresses all partial findings", async () => {
  const rows = makeScopeFailureFixture();
  const calls: Record<string, number> = { intents: 0, related_events: 0, missions: 0 };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    calls[source]++;
    if (source === "related_events" && calls[source] === 2) throw new Error("controlled upstream failure");
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 10,
  });
  assert.equal(result.incomplete, true);
  assert.equal(result.failureCode, "query_failed");
  assert.deepEqual(result.sources, ["related_events"]);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.queryStats.bySource, { intents: 3, related_events: 2, missions: 0 });
  assert.equal(result.queryStats.total, 5);
  assert.equal(calls.missions, 0);
});

test("E14.28: mission-state failure after complete event scan suppresses all partial findings", async () => {
  const rows = makeScopeFailureFixture();
  const calls: Record<string, number> = { intents: 0, related_events: 0, missions: 0 };
  const fetcher: RetryAuditPageFetcher = async (path, offset, limit, source) => {
    calls[source]++;
    if (source === "missions" && calls[source] === 2) throw new Error("controlled upstream failure");
    let scoped = rows[source];
    if (source !== "intents") {
      const workspaceFilter = parseInFilter(path, "workspace_id");
      const missionFilter = parseInFilter(path, source === "related_events" ? "mission_id" : "id");
      scoped = scoped.filter(row =>
        (!workspaceFilter || workspaceFilter.includes(row.workspace_id)) &&
        (!missionFilter || missionFilter.includes(source === "related_events" ? row.mission_id : row.id)),
      );
    }
    return scoped.slice(offset, offset + limit);
  };
  const result = await scanRetryTransitionAuditGaps(fetcher, {
    now: new Date("2026-11-30T15:00:00.000Z"),
    queryBudgetLimit: 10,
  });
  assert.equal(result.incomplete, true);
  assert.equal(result.failureCode, "query_failed");
  assert.deepEqual(result.sources, ["missions"]);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.queryStats.bySource, { intents: 3, related_events: 3, missions: 2 });
  assert.equal(result.queryStats.total, 8);
});


test("E14.30: conflicting or duplicate final retry audit evidence fails closed before mission reads", async () => {
  const transitionId = "transition-e14-30-conflict";
  const intent = makeIntent(transitionId);
  const finalEvent = (id: string, eventType: string) => ({
    id, workspace_id: workspaceId, mission_id: missionId, event_type: eventType,
    payload: { transitionId },
  });
  const cases = [
    {
      name: "final event type contradicts the intent",
      events: [finalEvent("event-conflict", "mission.failed")],
    },
    {
      name: "abort and final event coexist",
      events: [
        finalEvent("event-abort", "mission.retry_transition_aborted"),
        finalEvent("event-final", "mission.retry_scheduled"),
      ],
    },
    {
      name: "duplicate final events exist for one transition",
      events: [
        finalEvent("event-final-1", "mission.retry_scheduled"),
        finalEvent("event-final-2", "mission.retry_scheduled"),
      ],
    },
  ];
  for (const scenario of cases) {
    const calls: string[] = [];
    const result = await scanRetryTransitionAuditGaps(
      fakeFetcher({ intents: [intent], related_events: scenario.events, missions: missionState }, source => calls.push(source)),
      { now: new Date("2026-11-30T15:00:00.000Z") },
    );
    assert.equal(result.incomplete, true, scenario.name);
    assert.deepEqual(result.sources, ["related_events"], scenario.name);
    assert.equal(result.failureCode, "invalid_evidence", scenario.name);
    assert.deepEqual(result.findings, [], scenario.name);
    assert.equal(calls.includes("missions"), false, scenario.name);
    assert.equal(result.queryStats.bySource.missions, 0, scenario.name);
  }
});

test("E14.30: exact duplicate intent rows deduplicate to one finding", async () => {
  const intent = makeIntent("transition-e14-30-duplicate-intent");
  const duplicate = { ...intent, id: "intent-e14-30-duplicate-row" };
  const result = await scanRetryTransitionAuditGaps(
    fakeFetcher({ intents: [intent, duplicate], related_events: [], missions: missionState }),
    { now: new Date("2026-11-30T15:00:00.000Z") },
  );
  assert.equal(result.incomplete, false);
  assert.equal(result.failureCode, null);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].transitionId, intent.payload.transitionId);
  assert.equal(result.findings[0].state, "committed");
});


test("E14.31: final and abort audit evidence must reconcile with persisted mission state", async () => {
  const transitionId = "transition-e14-31-state";
  const intent = makeIntent(transitionId);
  const event = (id: string, eventType: string) => ({
    id, workspace_id: workspaceId, mission_id: missionId, event_type: eventType,
    payload: { transitionId },
  });
  const committed = { ...missionState[0] };
  const notCommitted = {
    ...missionState[0], status: "running", failure_code: null, run_after: null,
  };
  const diverged = { ...missionState[0], attempt_count: 4 };
  const cases = [
    { name: "matching final event and committed state", events: [event("final-ok", "mission.retry_scheduled")], missions: [committed], incomplete: false },
    { name: "final event but mission still running", events: [event("final-running", "mission.retry_scheduled")], missions: [notCommitted], incomplete: true },
    { name: "abort event and unchanged running state", events: [event("abort-running", "mission.retry_transition_aborted")], missions: [notCommitted], incomplete: false },
    { name: "abort event but committed state", events: [event("abort-committed", "mission.retry_transition_aborted")], missions: [committed], incomplete: true },
    { name: "abort event but divergent state", events: [event("abort-diverged", "mission.retry_transition_aborted")], missions: [diverged], incomplete: true },
    { name: "abort event but mission is missing", events: [event("abort-missing", "mission.retry_transition_aborted")], missions: [], incomplete: true },
  ];
  for (const scenario of cases) {
    const result = await scanRetryTransitionAuditGaps(
      fakeFetcher({ intents: [intent], related_events: scenario.events, missions: scenario.missions }),
      { now: new Date("2026-11-30T15:00:00.000Z") },
    );
    assert.equal(result.incomplete, scenario.incomplete, scenario.name);
    if (scenario.incomplete) {
      assert.deepEqual(result.sources, ["missions"], scenario.name);
      assert.equal(result.failureCode, "invalid_evidence", scenario.name);
      assert.deepEqual(result.findings, [], scenario.name);
    } else {
      assert.equal(result.failureCode, null, scenario.name);
      assert.deepEqual(result.findings, [], scenario.name);
    }
  }
});
