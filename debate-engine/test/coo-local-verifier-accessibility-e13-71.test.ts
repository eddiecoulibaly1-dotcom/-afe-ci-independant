import test from "node:test";
import assert from "node:assert/strict";
import { COO_HTML } from "../src/coo-platform.js";
test("E13.71 local verifier result panel is accessible and copy control has a clear label",()=>{assert.ok(COO_HTML.includes('role="status" aria-live="polite" aria-atomic="true"'));assert.ok(COO_HTML.includes('aria-label="Vérifier les deux fichiers exportés localement"'));assert.ok(COO_HTML.includes('aria-label="Copier le rapport de vérification local"'));assert.ok(COO_HTML.includes('data-coo-evidence-verifier-copy aria-label="Copier le rapport de vérification local" disabled'));});
