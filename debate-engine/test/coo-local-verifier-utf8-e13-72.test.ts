import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeCooEvidenceUtf8 } from "../src/coo-local-verifier-utf8.js";
import { COO_HTML } from "../src/coo-platform.js";

test("E13.72 strict UTF-8 decoding preserves accented, supplementary and multiline text", () => {
  const expected = "Décision DG — Côte d’Ivoire 🇨🇮\\nRéférence: é, ñ, 𐍈";
  assert.equal(decodeCooEvidenceUtf8(new TextEncoder().encode(expected)), expected);
});

test("E13.72 rejects malformed, truncated, overlong and surrogate UTF-8 sequences", () => {
  for (const bytes of [
    [0xc3, 0x28],       // invalid continuation
    [0xe2, 0x82],      // truncated sequence
    [0xc0, 0xaf],      // overlong encoding
    [0xed, 0xa0, 0x80],// encoded surrogate
    [0xf5, 0x80, 0x80, 0x80], // beyond Unicode maximum
  ]) {
    assert.throws(() => decodeCooEvidenceUtf8(new Uint8Array(bytes)), /UTF-8 invalide/);
  }
});

test("E13.72 browser verifier strictly decodes both raw files after bounds and hashes original bytes", () => {
  const source = readFileSync(new URL("../src/coo-platform.ts", import.meta.url), "utf8");
  const bounds = source.indexOf("cooValidateLocalFileBounds(manifestFile.size,dataFile.size)");
  const manifestRead = source.indexOf("manifestFile.arrayBuffer()", bounds);
  const dataRead = source.indexOf("dataFile.arrayBuffer()", bounds);
  const manifestDecode = source.indexOf("cooDecodeLocalEvidenceUtf8(manifestBytes)", bounds);
  const dataDecode = source.indexOf("cooDecodeLocalEvidenceUtf8(bytes)", bounds);
  const hash = source.indexOf("crypto.subtle.digest", bounds);
  assert.ok(bounds >= 0 && manifestRead > bounds && dataRead > bounds);
  assert.ok(manifestDecode > manifestRead && dataDecode > dataRead);
  assert.ok(hash > dataDecode);
  assert.ok(COO_HTML.includes("cooDecodeLocalEvidenceUtf8"));
  assert.ok(decodeCooEvidenceUtf8.toString().includes("fatal:true"));
});
