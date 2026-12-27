'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findSecurityPatterns } = require('../lib/security');

function scan(patchLines, filename = 'src/app.js') {
  return findSecurityPatterns([
    {
      filename,
      status: 'modified',
      patch: '@@ -0,0 +1,' + patchLines.length + ' @@\n' + patchLines.map((l) => '+' + l).join('\n'),
    },
  ]);
}

test('eval, shell from a variable, string-built SQL, innerHTML and disabled TLS give REVIEW', () => {
  const findings = scan([
    'const result = eval(userInput);',
    'const fn = new Function("a", body);',
    'exec("git " + branch);',
    'const q = "SELECT * FROM users WHERE id = " + userId;',
    'el.innerHTML = userHtml;',
    '<div dangerouslySetInnerHTML={{ __html: userHtml }} />',
    'const agent = new https.Agent({ rejectUnauthorized: false });',
    'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";',
  ]);
  const text = findings.map((f) => f.title).join('\n');
  assert.ok(text.includes('eval()'));
  assert.ok(text.includes('new Function()'));
  assert.ok(text.includes('Shell command'));
  assert.ok(text.includes('SQL built'));
  assert.ok(text.includes('innerHTML'));
  assert.ok(text.includes('TLS certificate check disabled'));
  assert.equal(findings.every((f) => f.severity === 'REVIEW'), true);
  assert.equal(findings.every((f) => f.category === 'security'), true);
});

test('plain http:// is flagged, localhost and comments are not', () => {
  assert.equal(scan(['fetch("http://api.example.org/data");']).length, 1);
  assert.equal(scan(['fetch("http://localhost:3000/data");']).length, 0);
  assert.equal(scan(['// see http://docs.example.org for details']).length, 0);
});

test('Math.random for a token or an id is flagged', () => {
  assert.equal(scan(['const token = Math.random().toString(36);']).length, 1);
  assert.equal(scan(['const jitter = Math.random() * 10;']).length, 0);
});

test('test paths and non-code files are skipped', () => {
  assert.equal(
    findSecurityPatterns([
      { filename: 'test/x.test.js', status: 'modified', patch: '@@ -0,0 +1,1 @@\n+eval(x);' },
      { filename: 'docs/a.md', status: 'modified', patch: '@@ -0,0 +1,1 @@\n+eval(x);' },
    ]).length,
    0
  );
});
