'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { REASONS } = require('../lib/reasons');
const { renderComment, makeFinding } = require('../lib/findings');
const { SECRET_PATTERNS } = require('../lib/secrets');
const { RULES: CODE_RULES } = require('../lib/code-errors');
const { RULES: SECURITY_RULES } = require('../lib/security');
const {
  file,
  testFile,
  makeContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
  run,
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

function bullets(body) {
  return body.split('\n').filter((line) => line.startsWith('- '));
}

test('every code in lib/reasons.js has a non-empty why, fix and a valid weight', () => {
  const codes = Object.keys(REASONS);
  assert.ok(codes.length >= 30, 'the table covers the rule set');
  for (const code of codes) {
    const entry = REASONS[code];
    assert.ok(entry, code + ' has an entry');
    assert.equal(typeof entry.why, 'string', code + ' why is text');
    assert.ok(entry.why.trim().length > 10, code + ' why explains the risk');
    assert.equal(typeof entry.fix, 'string', code + ' fix is text');
    assert.ok(entry.fix.trim().length > 10, code + ' fix gives an action');
    assert.ok(['high', 'medium', 'low'].includes(entry.weight), code + ' weight is valid');
  }
});

test('every code the rule modules can emit exists in the table', () => {
  const codes = new Set();
  for (const pattern of SECRET_PATTERNS) codes.add(pattern.code);
  codes.add('SECRET-ENTROPY');
  for (const rule of CODE_RULES) codes.add(rule.code);
  for (const rule of SECURITY_RULES) codes.add(rule.code);
  for (const code of [
    'RISK-SCRIPT',
    'RISK-SCRIPT-PIPE',
    'RISK-WF-PIPE',
    'RISK-WF',
    'RISK-URL-DEP',
    'RISK-ENV',
    'RISK-DELETE',
    'RISK-FILES',
    'RISK-RATIO',
    'RISK-NOPATCH',
    'HYG-DESC',
    'HYG-BIG',
    'HYG-TEST',
    'CHECK-FAIL',
    'CODE-SYNTAX',
    'AI-NOTE',
  ]) {
    codes.add(code);
  }
  for (const code of codes) {
    assert.ok(REASONS[code], code + ' is in lib/reasons.js');
  }
});

test('a finding takes its why, fix and weight from the table', () => {
  const finding = makeFinding('security', 'REVIEW', {
    file: 'src/a.js',
    line: 3,
    code: 'SEC-EVAL',
    title: 'eval() runs text as code',
  });
  assert.equal(finding.weight, 'high');
  assert.ok(finding.why.includes('run as code'));
  assert.ok(finding.fix.length > 10);
  assert.equal(finding.severity, 'REVIEW', 'high maps to REVIEW, never BLOCK');
});

test('summary, category lines and coverage line render for BLOCK, REVIEW and a skipped file', async () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  mockFiles([
    [
      file({ filename: 'config/prod.env', patch: '@@ -0,0 +1,1 @@\n+TOKEN=' + secret }),
      file({ filename: 'assets/logo.png', patch: undefined, additions: 0, deletions: 0 }),
      testFile(),
    ],
  ]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  const create = mockCommentCreate(61);
  mockLabels();

  const oldKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;

  try {
    await run(makeContext());
  } finally {
    if (oldKey !== undefined) process.env.GROQ_API_KEY = oldKey;
  }

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('Summary: 1 block'));
  assert.ok(body.includes('high 1'), 'one high finding');
  assert.ok(body.includes('Secrets: finds tokens, keys and private keys in added lines - 1 finding'));
  assert.ok(
    body.includes(
      'Risky changes: checks scripts, workflows, env files, deletions and diff size - 0 findings'
    ),
    'a skipped binary file is not passed to the rule checks'
  );
  assert.ok(body.includes('Coverage: 2/3 files reviewed (67%)'));
  assert.ok(body.includes('skipped: 0 ignore, 0 generated/lock, 1 binary or no patch, 0 over 1 MB'));
  assert.ok(body.includes('scan complete'));
  assert.ok(body.includes('AI pass off (GROQ_API_KEY is not set)'), 'AI pass is off without a key');
  assert.ok(body.includes('config/prod.env:1 HIGH [SECRET-GHP] Secret pattern'));
  assert.ok(body.includes('  why: '));
  assert.ok(body.includes('  fix: '));
  assert.ok(!body.includes(secret), 'no secret value in the comment');
});

test('the 100 cap cuts low findings first and says how many are left', () => {
  const high = Array.from({ length: 5 }, (_, i) =>
    makeFinding('security', 'REVIEW', { file: 'h' + i + '.js', line: 1, code: 'SEC-EVAL', title: 'High ' + i })
  );
  const low = Array.from({ length: 120 }, (_, i) =>
    makeFinding('hygiene', 'REVIEW', { file: 'l' + i + '.js', line: 1, code: 'HYG-TEST', title: 'Low ' + i })
  );

  const body = renderComment({ verdict: 'REVIEW', findings: [...low, ...high], sha: 'abc' });

  assert.equal(bullets(body).length, 100);
  assert.ok(body.includes('+25 more (see the log)'), '125 findings, 100 listed, 25 left out');
  assert.ok(bullets(body)[0].includes('HIGH'), 'high findings are listed first');
  assert.ok(body.includes('Low 94'), 'the 95th low finding is still listed');
  assert.ok(!body.includes('Low 95'), 'low findings are cut first');
});
