import test from "node:test";
import assert from "node:assert/strict";
import { MAX_LOCAL_EVIDENCE_MANIFEST_BYTES, MAX_LOCAL_EVIDENCE_EXPORT_BYTES, validateLocalCooVerifierFileBounds } from "../src/coo-local-verifier-file-bounds.js";
import { readFileSync } from "node:fs";
import { COO_HTML } from "../src/coo-platform.js";
test("E13.69 local verifier accepts file sizes at the safe limits",()=>{assert.deepEqual(validateLocalCooVerifierFileBounds(1,1),[]);assert.deepEqual(validateLocalCooVerifierFileBounds(MAX_LOCAL_EVIDENCE_MANIFEST_BYTES,MAX_LOCAL_EVIDENCE_EXPORT_BYTES),[])});
test("E13.69 local verifier rejects oversized and empty files before reading",()=>{assert.ok(validateLocalCooVerifierFileBounds(MAX_LOCAL_EVIDENCE_MANIFEST_BYTES+1,1).some(e=>e.includes("64 KiB")));assert.ok(validateLocalCooVerifierFileBounds(1,MAX_LOCAL_EVIDENCE_EXPORT_BYTES+1).some(e=>e.includes("10 MiB")));assert.equal(validateLocalCooVerifierFileBounds(0,0).length,2)});
test("E13.69 browser verifier checks size limits before File.text and arrayBuffer",()=>{const source=readFileSync(new URL("../src/coo-platform.ts",import.meta.url),"utf8");const bounds=source.indexOf("cooValidateLocalFileBounds(manifestFile.size,dataFile.size)"),manifestRead=source.indexOf("manifestFile.arrayBuffer()",bounds),bufferRead=source.indexOf("dataFile.arrayBuffer()",bounds);assert.ok(bounds>=0&&manifestRead>bounds&&bufferRead>bounds);assert.ok(COO_HTML.includes("cooValidateLocalFileBounds"))});
