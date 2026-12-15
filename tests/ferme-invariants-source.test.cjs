const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('index.html', 'utf8');
test('egg collection rejects zero, fractions and non-finite quantities in both entry paths', () => {
  assert.match(html, /Number\.isSafeInteger\(\+v\.qty\)\|\|\+v\.qty<1/);
  assert.match(html, /Number\.isSafeInteger\(qty\)\|\|qty<1/);
});
test('mortality cannot exceed a lot current headcount and must be a positive integer', () => {
  assert.match(html, /Number\.isSafeInteger\(n\)\|\|n<1\|\|n>Number\(l\.current\|\|0\)/);
  assert.match(html, /l\.current=Number\(l\.current\)-n/);
});
