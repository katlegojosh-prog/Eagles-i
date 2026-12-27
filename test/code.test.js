'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { findCodeErrors, checkSyntax } = require('../lib/code-errors');
const {
  file,
  testFile,
  makeContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
  mockContents,
  run,
  SHA,
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

function scan(patchLines) {
  return findCodeErrors([
    {
      filename: 'src/app.js',
      status: 'modified',
      patch: '@@ -0,0 +1,' + patchLines.length + ' @@\n' + patchLines.map((l) => '+' + l).join('\n'),
    },
  ]);
}

test('conflict markers, debugger, empty catch, TODO and secret logging give REVIEW', () => {
  const findings = scan([
    '<<<<<<< HEAD',
    'debugger;',
    'try { run(); } catch (error) {}',
    '// TODO: remove this hack',
    'console.log("token", userToken);',
  ]);
  const text = findings.map((f) => f.title).join('\n');
  assert.ok(text.includes('Merge conflict marker'));
  assert.ok(text.includes('Debugger'));
  assert.ok(text.includes('Empty catch'));
  assert.ok(text.includes('TODO or FIXME'));
  assert.ok(text.includes('may print a secret'));
  assert.equal(findings.every((f) => f.severity === 'REVIEW'), true);
  assert.equal(findings.every((f) => f.category === 'code'), true);
});

test('a multiline empty catch block is found too', () => {
  const findings = scan(['try { run(); }', 'catch (error) {', '}']);
  assert.equal(findings.length, 1);
  assert.ok(findings[0].title.includes('Empty catch'));
});

test('test paths, node_modules and non-code files are not scanned', () => {
  assert.equal(
    findCodeErrors([
      { filename: 'tests/a.test.js', status: 'modified', patch: '@@ -0,0 +1,1 @@\n+debugger;' },
      { filename: 'node_modules/x/i.js', status: 'modified', patch: '@@ -0,0 +1,1 @@\n+debugger;' },
      { filename: 'docs/readme.md', status: 'modified', patch: '@@ -0,0 +1,1 @@\n+TODO: later' },
    ]).length,
    0
  );
});

test('checkSyntax reports a real parse error and skips module syntax', () => {
  assert.equal(checkSyntax('const a = 1;', 'a.js').ok, true);
  const broken = checkSyntax('function (', 'b.js');
  assert.equal(broken.ok, false);
  assert.equal(typeof broken.message, 'string');
  assert.equal(checkSyntax('import x from "y";', 'c.js').skipped, true);
});

test('a syntax error in a changed .js file becomes a REVIEW finding in the comment', async () => {
  mockFiles([
    [
      file({ filename: 'src/bad.js', patch: '@@ -0,0 +1,1 @@\n+function (' }),
      testFile(),
    ],
  ]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  mockContents('src/bad.js', 'function (', 200);
  const create = mockCommentCreate(11);
  const labels = mockLabels();

  await run(makeContext(SHA));

  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - REVIEW'));
  assert.ok(create.bodies[0].includes('Syntax error:'));
  assert.deepEqual(labels.records.added, [['Eagles-i:review']]);
});
