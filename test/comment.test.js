'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderComment, verdictFor, makeFinding } = require('../lib/findings');

function many(count, severity = 'REVIEW') {
  return Array.from({ length: count }, (_, i) =>
    makeFinding('security', severity, { file: 'src/f' + i + '.js', line: i + 1, title: 'Finding ' + i })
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
    makeFinding('secrets', 'BLOCK', { file: 'src/a.js', line: 4, title: 'Secret pattern `GitHub token ghp_`' }),
    makeFinding('risky', 'REVIEW', { file: 'src/b.js', title: 'Deleted file: src/b.js' }),
  ];
  const body = renderComment({ verdict: 'BLOCK', findings, sha: 'deadbeef' });
  assert.ok(body.startsWith('<!-- eagles-i -->'));
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('Commit: `deadbeef`'));
  assert.ok(body.includes('secrets 1'));
  assert.ok(body.includes('risky 1'));
  assert.ok(body.includes('src/a.js:4 - Secret pattern'));
  assert.ok(!body.includes('src/b.js'), 'lower findings wait until the block is fixed');
});

test('a REVIEW comment lists every review finding, grouped by category', () => {
  const findings = [
    makeFinding('risky', 'REVIEW', { file: 'src/b.js', title: 'Deleted file: src/b.js' }),
    makeFinding('security', 'REVIEW', { file: 'src/c.js', line: 9, title: 'eval() runs text as code' }),
    makeFinding('ai', 'INFO', { file: 'src/d.js', line: 2, title: 'Style note' }),
  ];
  const body = renderComment({ verdict: 'REVIEW', findings, sha: 'abc' });
  assert.ok(body.includes('src/b.js - Deleted file: src/b.js'));
  assert.ok(body.includes('src/c.js:9 - eval() runs text as code'));
  assert.ok(body.includes('src/d.js:2 - Style note'));
});

test('over 50 findings: the list is cut and a +N more line is added', () => {
  const body = renderComment({ verdict: 'REVIEW', findings: many(60, 'REVIEW'), sha: 'abc' });
  assert.equal(bullets(body).length, 50);
  assert.ok(body.includes('+10 more'));
});

test('duplicate findings are listed once', () => {
  const item = makeFinding('security', 'REVIEW', { file: 'src/a.js', line: 3, title: 'eval() runs text as code' });
  const body = renderComment({ verdict: 'REVIEW', findings: [item, { ...item }], sha: 'abc' });
  assert.equal(bullets(body).length, 1);
});
