'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('Preview startup remains local-only until an isolated cloud backend is verified', () => {
  const startupAt = html.lastIndexOf('render();');
  assert.notEqual(startupAt, -1, 'application startup render must exist');
  const startup = html.slice(startupAt, html.indexOf('</script>', startupAt));
  assert.doesNotMatch(startup, /connectCloud\s*\(/, 'startup must not connect to Supabase automatically');
  assert.match(startup, /Mode local sécurisé/, 'the UI must clearly identify local-only mode');
});
