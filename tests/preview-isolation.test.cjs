"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isIsolatedPreviewHost } = require("../ferme-core");

test("dedicated preview aliases never initialize the cloud client", () => {
  assert.equal(isIsolatedPreviewHost("afe-ci-ferme-boutique-preview.vercel.app", ""), true);
  assert.equal(isIsolatedPreviewHost("afe-ci-ferme-boutique-preview-eddiecoulibaly1-dotcom.vercel.app", ""), true);
  assert.equal(isIsolatedPreviewHost("afe-ci-ferme-boutique-preview-52gf5bzd9-eddiecoulibaly1-dotcom.vercel.app", ""), true);
});

test("unrelated production hosts remain cloud-enabled unless explicitly opted into isolation", () => {
  assert.equal(isIsolatedPreviewHost("afe-ci-independant.vercel.app", ""), false);
  assert.equal(isIsolatedPreviewHost("example.com", ""), false);
  assert.equal(isIsolatedPreviewHost("example.com", "?afe-ci-preview=1"), true);
});

test("hostname matching rejects lookalike non-vercel domains", () => {
  assert.equal(isIsolatedPreviewHost("afe-ci-ferme-boutique-preview-attacker.example", ""), false);
});
