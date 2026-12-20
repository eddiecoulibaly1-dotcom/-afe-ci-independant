const test = require("node:test");
const assert = require("node:assert/strict");
const age = require("../farm-age.js");

test("calcule jours et semaines depuis la date d’éclosion", () => {
  assert.deepEqual(age.ageOn("2026-12-01", "2026-12-03"), {status:"ok",days:2,weeks:0,remainderDays:2});
  assert.equal(age.format(age.ageOn("2026-11-01","2026-12-03")), "32 j · 4 sem. + 4 j");
});
test("refuse dates impossibles, manquantes et futures", () => {
  assert.equal(age.ageOn("2026-02-30","2026-03-01").status,"invalid");
  assert.equal(age.ageOn("","2026-03-01").status,"invalid");
  assert.equal(age.ageOn("2026-12-04","2026-12-03").status,"future");
});
test("ne décale pas les dates calendrier locales", () => {
  assert.equal(age.localToday(new Date(2026,11,3,0,5)), "2026-12-03");
});

test("migre hatchDate vers birthDate sans déduire depuis date d’arrivée", () => {
  const input = { lots: [{ id: "a", date: "2026-01-02", hatchDate: "2026-01-01" }, { id: "b", date: "2026-01-02" }] };
  const migrated = age.migrateData(input);
  assert.equal(migrated.lots[0].birthDate, "2026-01-01");
  assert.equal(migrated.lots[1].birthDate, undefined);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(age.migrateData(migrated).lots[0].birthDate, "2026-01-01");
});
test("actualise le jour civil local sans parser YYYY-MM-DD en UTC", () => {
  assert.equal(age.localToday(new Date(2026, 11, 20, 0, 1)), "2026-12-20");
});


test("le script inline du prototype est syntaxiquement valide", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1, "un script inline doit être présent");
  const inline = scripts[scripts.length - 1][1];
  assert.doesNotThrow(() => new vm.Script(inline, { filename: "index.html:inline-script" }));
});

test("gère les années 0000–0099 et les années bissextiles", () => {
  assert.deepEqual(age.ageOn("0099-12-31", "0100-01-01"), {
    status: "ok", days: 1, weeks: 0, remainderDays: 1
  });
  assert.equal(age.ageOn("0096-02-28", "0096-03-01").days, 2);
  assert.equal(age.ageOn("0001-01-01", "0001-01-08").days, 7);
});
