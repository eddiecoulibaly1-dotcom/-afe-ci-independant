# COO Runtime Corrective Work — P0/P1

Scope: **AFE-CI Autonomous Organization / COO only**. Target branch: `feature/autonomous-organization-v1`. Preview and confirmed test environment only. Debate Engine is out of scope except shared CI checks.

## Baseline evidence

Operational report observed:
- 7 missions total; 2 administratively completed, 5 active.
- 15 tasks total; all 15 open; 0 blocked; 0 overdue.
- 2 completed missions unverified; 0 verified completed.
- Risk & Control reports 67% mission closure while all 4 associated tasks remain open (0% task completion).
- No risk missions or alerts reported despite these integrity anomalies.

## P0 — Mission/task/deliverable integrity and anomaly detection

### P0.1 Canonical mission closure predicate
Use a single shared predicate for status/reporting/alerts/dashboard:
- Mission is operationally verified-complete only if it has at least one operational task, every required task is in a terminal-success state, every required task has registered deliverables, each deliverable has verification evidence and reviewer state required by policy, and no unresolved critical integrity anomaly exists.
- Administrative status (e.g. mission.status=completed) is not proof of operational completion.
- Cancellation/waiver paths must be explicit, reasoned, actor-attributed, timestamped, and auditable. No silent exemptions.
- Do not let an executing agent self-review its own work.

### P0.2 Automated anomaly detection
Create alert/risk findings for at least:
- Mission marked completed with zero tasks.
- Mission marked completed while one or more tasks remain open/in-progress/blocked/failed.
- Mission marked completed without required deliverables.
- Deliverable missing verification, provenance, or required independent review.
- Mission closure metric disagrees with verified task/deliverable metrics.
- Mission has no progress beyond the configured stagnation threshold.
- Required task or deliverable records are missing, duplicated, orphaned, or inconsistent.
Alerts must be stable/idempotent, deduplicated by anomaly identity, retain evidence references, and remain open until the anomaly is corrected and re-verified.

### P0.3 Metric semantics
Report separately:
- administrative mission closure rate;
- task completion rate;
- deliverable verification rate;
- verified operational completion rate;
- unverified completed missions;
- critical anomalies and active risk missions.
Never label administrative closure as operational success. Denominators must be explicit; zero denominators are “not calculable”, not 0%.

### P0.4 Decision readiness
DG decision-ready must be false when mandatory tasks are unfinished, required deliverables absent/unverified, critical integrity findings open, or data quality prevents validation. Any waiver requires explicit authorized approval and audit evidence.

### P0 regression test matrix
1. Completed mission with zero tasks -> critical finding, unverified, decision-ready=false.
2. Completed mission with one open task -> critical finding; verified completion=false.
3. Completed mission with one blocked/failed task -> unverified; risk finding.
4. Completed mission with tasks finished but no deliverables -> critical finding.
5. Deliverable present but verification absent -> unverified finding.
6. Deliverable reviewer is same executing agent -> rejected/flagged; independent review required.
7. All tasks successful + required deliverables verified + independent review + no critical anomaly -> verified-complete.
8. Re-running report/alert generation -> no duplicate alerts; same stable idempotency key.
9. Correcting anomaly -> alert enters existing resolution/reverification lifecycle; history preserved.
10. Mission administrative closure rate 67%, task completion 0% -> report both distinctly and raise inconsistency finding.
11. No missions/tasks -> metrics “not calculable” and no divide-by-zero.
12. Mission with explicit authorized waiver -> waiver details and actor/time/reason visible; no silent bypass.
13. Missing/orphan/duplicate task or deliverable evidence -> integrity finding.
14. Status mutation alone cannot make mission verified-complete.

## P1 — Execution observability, recovery, and report quality

### P1.1 Execution state visibility
Mission and task timelines expose planned, assigned, started, progress, blocked, failed, retrying, completed, reviewed, and verified states where applicable. Each state transition records actor, timestamp, reason, and trace/correlation ID.

### P1.2 Stagnation and retry recovery
Detect missions/tasks with no meaningful progress past configured thresholds. Retry only retryable failures, enforce bounded retries/backoff, avoid duplicate side effects through idempotency keys, and escalate terminal failures. Preserve retry history.

### P1.3 Separate report contracts
Provide two distinct outputs:
- COO operational portfolio report (missions/tasks/agents/status/incidents/metrics).
- Mission final report (actual requested analysis, results, calculations, evidence, gaps, assumptions, recommendations, and conclusion).
A portfolio report cannot substitute for a mission deliverable.

### P1.4 Request-to-deliverable completeness
Before finalization, extract mandatory requirements from the original mission request, map each requirement to a concrete deliverable/evidence location, and mark each as satisfied, partial, missing, or not applicable with a reason. Missing mandatory requirements block completion.

### P1 regression test matrix
1. Stagnant task beyond threshold -> warning/risk item with evidence and owner.
2. Retryable failure -> bounded retry with backoff and trace; no duplicate task or side effect.
3. Retry exhaustion -> terminal failure and escalation.
4. Non-retryable failure -> no automatic retry; escalation path.
5. Duplicate execution event -> idempotent handling.
6. Mission final report generated while COO portfolio report remains separately accessible.
7. Original request with N mandatory requirements -> all mapped; any missing requirement blocks completion.
8. Partial deliverable -> status partial and mission remains incomplete.
9. Mission final report includes source/provenance and explicit assumptions; invented evidence is rejected.
10. Agent/task/deliverable/mission timelines correlate via trace IDs.

## Acceptance criteria

- All P0 and P1 regression tests pass.
- Strict typecheck, targeted tests, full test suite, and production build pass.
- CI is green on the corrective branch and PR.
- Vercel Preview deployment is READY and its build events are inspected.
- Preview-only functional verification is performed where access permits; SSO restrictions are not bypassed.
- Database/runtime mutation tests run only against a confirmed isolated test/Preview database. If isolation cannot be confirmed, tests remain mocked/read-only and migration is not applied.
- No Production deployment or mutation, no main/master merge, no secrets/config/permission/branch-protection changes, no destructive operations.
- Automated/independent review is satisfactory before merge; if unavailable, PR remains Draft.
- Report evidence includes commit, PR, test counts, CI run, Preview deployment, logs, limitations, and remaining risk.

## Implementation sequencing

1. P0.1 canonical closure predicate and P0.2 anomaly detector.
2. P0.3 metric contract and P0.4 decision-readiness gate.
3. P0 regression suite and report/dashboard integration.
4. P1.1 execution timeline and traceability.
5. P1.2 retry/stagnation/failure recovery.
6. P1.3 separate report contracts.
7. P1.4 request-to-deliverable completeness gate.
8. Preview/test verification, independent review, then next safe lot.

## Safety and evidence

No direct SSO bypass. No Production. No destructive changes. No secrets. No DB migration unless indispensable, reversible, and Preview/test isolation is confirmed. Missing runtime logs do not prove successful execution.
