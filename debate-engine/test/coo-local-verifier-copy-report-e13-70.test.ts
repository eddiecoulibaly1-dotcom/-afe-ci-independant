import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("E13.70 local verifier exposes copyable report only after verification",()=>{const source=readFileSync(new URL("../src/coo-platform.ts",import.meta.url),"utf8");assert.ok(source.includes("data-coo-evidence-verifier-copy"));assert.ok(source.includes("panel.dataset.report=lines.join"));assert.ok(source.includes("navigator.clipboard.writeText(report)"));assert.ok(source.includes("copyButton.disabled=true"));assert.ok(source.includes("copyButton.disabled=false"));});
