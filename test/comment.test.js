'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderComment, verdictFor, makeFinding } = require('../lib/findings');

function many(count, severity = 'REVIEW', code = 'SEC-EVAL') {
  return Array.from({ length: count }, (_, i) =>
    makeFinding('security', severity, { file: 'src/f' + i + '.js', line: i + 1, code, title: 'Finding ' + i })
  );
}

function bullets(body) {
  return body.split('\n').filter((line) => line.startsWith('- '));
}

test('verdict: one BLOCK wins, else REVIEW, else SAFE', () => {
  assert.equal(verdictFor([]), 'SAFE');
  assert.equal(verdictFor(many(1, 'REVIEW')), 'REVIEW');
  assert.equal(verdictFor([...many(1, 'REVIEW'), ...many(1, 'BLOCK')]), 'BLOCK');
  assert.equal(verdictFor(many(3, 'INFO')), 'SAFE', 'INFO never changes the verdict');
});

test('comment shows marker, verdict, commit, counts per category and the findings', () => {
  const findings = [
    makeFinding('secrets', 'BLOCK', { file: 'src/a.js', line: 4, code: 'SECRET-GHP', title: 'Secret pattern `GitHub token ghp_`' }),
    makeFinding('risky', 'REVIEW', { file: 'src/b.js', code: 'RISK-DELETE', title: 'Deleted file: src/b.js' }),
  ];
  const body = renderComment({ verdict: 'BLOCK', findings, sha: 'deadbeef' });
  assert.ok(body.startsWith('<!-- eagles-i -->'));
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('Commit: `deadbeef`'));
  assert.ok(body.includes('Summary: 1 block · 1 review'));
  assert.ok(body.includes('Secrets: finds tokens, keys and private keys in added lines - 1 finding'));
  assert.ok(body.includes('src/a.js:4 HIGH [SECRET-GHP] Secret pattern'));
  assert.ok(body.includes('  why: '));
  assert.ok(body.includes('  fix: '));
  assert.ok(!body.includes('src/b.js'), 'lower findings wait until the block is fixed');
});

test('a REVIEW comment lists every review finding, grouped by category', () => {
  const findings = [
    makeFinding('risky', 'REVIEW', { file: 'src/b.js', code: 'RISK-DELETE', title: 'Deleted file: src/b.js' }),
    makeFinding('security', 'REVIEW', { file: 'src/c.js', line: 9, code: 'SEC-EVAL', title: 'eval() runs text as code' }),
    makeFinding('ai', 'INFO', { file: 'src/d.js', line: 2, code: 'AI-NOTE', title: 'Style note' }),
  ];
  const body = renderComment({ verdict: 'REVIEW', findings, sha: 'abc' });
  assert.ok(body.includes('src/b.js LOW [RISK-DELETE] Deleted file: src/b.js'));
  assert.ok(body.includes('src/c.js:9 HIGH [SEC-EVAL] eval() runs text as code'));
  assert.ok(body.includes('src/d.js:2 LOW [AI-NOTE] Style note'));
});

test('over the limit: the list is cut and a +N more line is added', () => {
  const body = renderComment({ verdict: 'REVIEW', findings: many(120, 'REVIEW'), sha: 'abc' });
  assert.equal(bullets(body).length, 100);
  assert.ok(body.includes('+20 more (see the log)'));
});

test('duplicate findings are listed once', () => {
  const item = makeFinding('security', 'REVIEW', { file: 'src/a.js', line: 3, code: 'SEC-EVAL', title: 'eval() runs text as code' });
  const body = renderComment({ verdict: 'REVIEW', findings: [item, { ...item }], sha: 'abc' });
  assert.equal(bullets(body).length, 1);
});
