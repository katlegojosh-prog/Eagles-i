'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runAiPass, buildDiffText, parseModelJson } = require('../lib/ai');

function respondent(content, status = 200) {
  return async () => ({ ok: status === 200, status, json: async () => ({ choices: [{ message: { content } }] }) });
}

function logs() {
  const rows = [];
  return { rows, info: () => {}, warn: (m) => rows.push(m), error: () => {}, debug: () => {} };
}

const files = [
  {
    filename: 'src/a.js',
    status: 'modified',
    patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;',
  },
];

test('good JSON becomes findings; high is REVIEW and medium is INFO', async () => {
  const content = JSON.stringify({
    findings: [
      { file: 'src/a.js', line: 2, severity: 'high', title: 'Off by one', why: 'Loop ends early', fix: 'Use <=' },
      { file: 'src/a.js', line: 2, severity: 'medium', title: 'Name', why: 'unclear', fix: 'rename' },
      { file: 'src/a.js', line: 2, severity: 'critical', title: 'ignored' },
    ],
  });
  const findings = await runAiPass({ apiKey: 'k', files, log: logs(), fetchImpl: respondent(content) });
  assert.equal(findings.length, 2);
  assert.equal(findings[0].severity, 'REVIEW');
  assert.equal(findings[1].severity, 'INFO');
  assert.ok(findings[0].title.includes('Off by one'));
  assert.ok(!findings.some((f) => f.title === 'ignored'), 'unknown severity is dropped');
});

test('bad JSON is logged and ignored', async () => {
  const log = logs();
  const findings = await runAiPass({ apiKey: 'k', files, log, fetchImpl: respondent('sorry, no json') });
  assert.deepEqual(findings, []);
  assert.equal(log.rows.length, 1);
  assert.ok(log.rows[0].includes('not the expected JSON'));
});

test('a 500 or a network failure is logged and ignored', async () => {
  const log = logs();
  assert.deepEqual(await runAiPass({ apiKey: 'k', files, log, fetchImpl: respondent('', 500) }), []);
  assert.ok(log.rows[0].includes('Groq returned 500'));

  const throwing = async () => {
    throw new Error('socket hang up');
  };
  assert.deepEqual(await runAiPass({ apiKey: 'k', files, log: logs(), fetchImpl: throwing }), []);
});

test('a timeout aborts the call and returns no findings', async () => {
  const slow = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  const log = logs();
  const findings = await runAiPass({ apiKey: 'k', files, log, fetchImpl: slow, timeoutMs: 20 });
  assert.deepEqual(findings, []);
  assert.ok(log.rows.some((row) => row.includes('timeout')));
});

test('no key means no call at all', async () => {
  let called = false;
  await runAiPass({ apiKey: '', files, log: logs(), fetchImpl: async () => { called = true; } });
  assert.equal(called, false);
});

test('secret lines and lockfiles never reach the model', async () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const withSecret = [
    { filename: 'src/leak.js', patch: '@@ -0,0 +1,1 @@\n+const t = "' + secret + '";' },
    { filename: 'package-lock.json', patch: '@@ -1,1 +1,2 @@\n+ "x": "1"' },
    ...files,
  ];
  let sent = '';
  const capture = async (_url, options) => {
    sent = options.body;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) };
  };
  await runAiPass({ apiKey: 'k', files: withSecret, log: logs(), fetchImpl: capture });
  assert.ok(!sent.includes(secret), 'secret value is not in the request');
  assert.ok(!sent.includes('package-lock.json'));
  assert.ok(sent.includes('src/a.js'));
  assert.ok(buildDiffText(withSecret).text.length <= 24000);
});

test('model findings duplicate to a rule finding by file and +-2 lines are dropped', async () => {
  const existing = [{ category: 'security', severity: 'REVIEW', file: 'src/a.js', line: 10, title: 'eval' }];
  const content = JSON.stringify({
    findings: [
      { file: 'src/a.js', line: 11, severity: 'high', title: 'Same place' },
      { file: 'src/a.js', line: 40, severity: 'high', title: 'New place' },
    ],
  });
  const findings = await runAiPass({ apiKey: 'k', files, existing, log: logs(), fetchImpl: respondent(content) });
  assert.equal(findings.length, 1);
  assert.ok(findings[0].title.includes('New place'));
});

test('parseModelJson accepts a bare array too', () => {
  assert.deepEqual(parseModelJson('[{"file":"a","line":1}]'), [{ file: 'a', line: 1 }]);
  assert.equal(parseModelJson('nope'), null);
});
