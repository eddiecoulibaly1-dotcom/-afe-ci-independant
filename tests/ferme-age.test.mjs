import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function parseLocalDate(');
const end = html.indexOf('function go(', start);
assert.ok(start >= 0 && end > start, 'age helpers must remain available in the app');
const sandbox = {};
vm.runInNewContext(html.slice(start, end), sandbox);
const { parseLocalDate, lotAge, applyMortality } = sandbox;

test('strict local calendar dates reject impossible and malformed dates', () => {
  assert.equal(parseLocalDate('2026-02-29'), null);
  assert.equal(parseLocalDate('2026-13-01'), null);
  assert.equal(parseLocalDate('2026-2-01'), null);
  assert.deepEqual({ ...parseLocalDate('2024-02-29') }, { y: 2024, m: 2, d: 29 });
});

test('age is expressed in days and weeks plus remaining days', () => {
  const age = lotAge({ hatchDate: '2026-11-28' }, new Date(2026, 11, 5, 12));
  assert.equal(age.days, 7);
  assert.equal(age.weeks, 1);
  assert.equal(age.remainder, 0);
  assert.match(age.label, /7 j · 1 sem\. \+ 0 j/);
});

test('future and missing hatch dates never fall back to arrival date', () => {
  assert.equal(lotAge({ hatchDate: '' }, new Date(2026, 11, 5)).days, null);
  assert.match(lotAge({ hatchDate: '2026-12-06', date: '2026-01-01' }, new Date(2026, 11, 5)).label, /future/);
  assert.match(lotAge({ hatchDate: 'bad' }, new Date(2026, 11, 5)).label, /invalide/);
});

test('calendar-day age remains stable across local DST transitions', () => {
  const age = lotAge({ hatchDate: '2026-03-28' }, new Date(2026, 2, 30, 12));
  assert.equal(age.days, 2);
});

test('egg seven-day window uses local calendar date instead of UTC conversion', () => {
  assert.match(html, /d\.setDate\(d\.getDate\(\)-6\);let from=localDateKey\(d\)/);
  assert.doesNotMatch(html, /d\.setDate\(d\.getDate\(\)-6\);let from=d\.toISOString\(\)\.slice\(0,10\)/);
});

test('schema migration is additive and preserves existing lot fields', () => {
  assert.match(html, /y\.lots=\(y\.lots\|\|\[\]\)\.map\(l=>\(\{\.\.\.l,hatchDate:typeof l\.hatchDate==='string'\?l\.hatchDate:''\}\)\)/);
  assert.match(html, /Number\(x\.schemaVersion\)\|\|0\)<3/);
  assert.match(html, /schemaVersion=3/);
});

test('local app bootstrap does not require the Supabase CDN SDK', () => {
  assert.ok(html.includes('const supa=window.supabase?.createClient?'));
  assert.ok(html.includes('async function connectCloud(){if(!supa){'));
  assert.ok(html.includes('Mode local hors ligne'));
  assert.ok(html.includes("render();document.getElementById('cDate')"));
});

test('legacy backup import adds an empty hatchDate without replacing arrival or other lot fields', () => {
  assert.match(html, /schemaVersion:3,lots:\(Array\.isArray\(x\.lots\)\?x\.lots:\[\]\)\.map\(l=>\(\{\.\.\.l,hatchDate:typeof l\.hatchDate==='string'\?l\.hatchDate:''\}\)\)/);
  assert.match(html, /db=\{\.\.\.structuredClone\(base\),\.\.\.x,schemaVersion:3/);
});

test('mortality invariant rejects counts above available headcount without mutating the lot', () => {
  const lot = { current: 5 };
  assert.equal(applyMortality(lot, 6), false);
  assert.equal(lot.current, 5);
});

test('mortality invariant accepts a valid count and subtracts exactly once', () => {
  const lot = { current: 5 };
  assert.equal(applyMortality(lot, 2), true);
  assert.equal(lot.current, 3);
});

test('mortality invariant rejects zero, negative, fractional and unsafe counts', () => {
  for (const count of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 'abc']) {
    const lot = { current: 5 };
    assert.equal(applyMortality(lot, count), false);
    assert.equal(lot.current, 5);
  }
});

test('mortality invariant rejects invalid lot balances', () => {
  for (const current of [-1, 1.5, NaN, Infinity]) {
    const lot = { current };
    assert.equal(applyMortality(lot, 1), false);
    assert.equal(lot.current, current);
  }
});

test('real health form invokes the mortality guard before recording the incident', () => {
  const handlerStart = html.indexOf('function addHealth()');
  const handlerEnd = html.indexOf('function addFinance()', handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart, 'health form handler must exist');
  const handler = html.slice(handlerStart, handlerEnd);
  const guard = handler.indexOf("v.type==='Mortalité'&&l&&!applyMortality(l,v.count)");
  const record = handler.indexOf('db.health.unshift');
  assert.ok(guard >= 0, 'health form must call applyMortality for a selected lot');
  assert.ok(record > guard, 'incident must only be recorded after the guard passes');
  assert.match(handler, /return false\}db\.health\.unshift/);
  const askStart = html.indexOf('function ask(');
  const askEnd = html.indexOf('const inp=', askStart);
  assert.ok(askStart >= 0 && askEnd > askStart, 'dialog submit handler must exist');
  assert.match(html.slice(askStart, askEnd), /if\(fn\(v\)!==false\)box\.remove\(\)/);
});
