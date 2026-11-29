import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verifyCommittedPublicationSnapshot } from "../src/autonomous-agents/publication-recovery.js";

const worker = await readFile(new URL("../src/autonomous-agents/worker.ts", import.meta.url), "utf8");

const publishedAt = "2026-11-29T06:00:00.000Z";
const publicationId = "pub-018";
const missionId = "mission-018";
const workspaceId = "workspace-018";
const scope = { missionId, workspaceId };
const semanticReviewFixture = {
  reviewerId:"system:semantic-review:openai:gpt-4.1-mini",reviewerProvider:"openai",reviewerModel:"gpt-4.1-mini",
  verdict:"accepted",findings:[{code:"TRACEABILITY",severity:"minor",message:"Citation verified in mission summary.",citations:[{sourceId:"mission.summary",quote:"Mission summary with verifiable content."}]}],
  citationsVerified:true,reviewedAt:publishedAt,closureEligible:false
};
const deterministicGateFixture = {
  workspaceId,missionId,submittingAgentId:"executor-018",reviewerAgentId:"system:independent-evidence-gate",
  verdict:"accepted",findings:[],reviewedAt:publishedAt,closureEligible:false,qualityScore:100,
  qualityChecks:[
    {criterion:"objective_alignment",passed:true,detail:"Objective coverage verified."},
    {criterion:"traceability",passed:true,detail:"Evidence traceability verified."},
    {criterion:"analytical_depth",passed:true,detail:"Analytical depth verified."}
  ]
};
const reviewReport = {
  workspa¶»§q«^