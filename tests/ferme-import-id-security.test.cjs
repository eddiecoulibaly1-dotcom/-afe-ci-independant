const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');

test('import migration replaces hostile IDs before inline handlers render', () => {
  assert.match(html, /const safeId=typeof item\.id==='string'&&\/\^\[A-Za-z0-9_-\]\{1,80\}\$\/\.test\(item\.id\)\?item\.id:id\(\)/);
  for (const collection of ['products','orders','lots','feeds','health','finance','consumptions','eggs']) {
    assert.match(html, new RegExp(`['"]${collection}['"]`));
  }
});

test('all imported collections pass through the same ID normalizer', () => {
  assert.match(html, /for\(const key of \['products','orders','lots','feeds','health','finance','consumptions','eggs'\]\)/);
  assert.match(html, /migrated\[key\]=migrated\[key\]\.map\(item=>/);
  assert.match(html, /return \{\.\.\.item,id:safeId\}/);
});

test('ID allowlist excludes quote and markup characters used by inline handlers', () => {
  const allowed = /^[A-Za-z0-9_-]{1,80}$/;
  for (const hostile of [
    `x');alert(1);//`,
    `x" onmouseover="alert(1)`,
    `<img src=x onerror=alert(1)>`,
    `x\\${'\\'}');document.body.innerHTML='pwned';//`
  ]) assert.equal(allowed.test(hostile), false);
  assert.equal(allowed.test('lot_2026-01'), true);
});
