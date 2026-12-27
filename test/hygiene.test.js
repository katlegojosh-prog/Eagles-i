'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { findHygiene } = require('../lib/hygiene');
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

function titles(findings) {
  return findings.map((f) => f.title).join('\n');
}

test('empty description, a large diff and code without a test change give REVIEW', () => {
  const empty = findHygiene({ files: [file(), testFile()], body: '' });
  assert.ok(titles(empty).includes('description is empty'));

  const nullBody = findHygiene({ files: [file(), testFile()], body: null });
  assert.ok(titles(nullBody).includes('description is empty'));

  const unknown = findHygiene({ files: [file(), testFile()], body: undefined });
  assert.equal(unknown.length, 0, 'no data means no judgement');

  const big = findHygiene({
    files: [file({ additions: 900, deletions: 400 })],
    body: 'text',
  });
  assert.ok(titles(big).includes('Large diff: 1300 changed lines'));

  const noTest = findHygiene({ files: [file({ filename: 'src/a.js' })], body: 'text' });
  assert.ok(titles(noTest).includes('no test file change'));
  assert.equal(noTest[0].severity, 'REVIEW');
});

test('test-only and docs changes do not ask for a test change', () => {
  assert.equal(findHygiene({ files: [testFile()], body: 'text' }).length, 0);
  assert.equal(
    findHygiene({ files: [file({ filename: 'docs/a.md', status: 'modified' })], body: 'text' }).length,
    0
  );
});

test('an empty PR description in a real run gives REVIEW in the comment', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  const create = mockCommentCreate(21);
  const labels = mockLabels();

  const context = makeContext();
  context.payload.pull_request.body = '   ';

  await run(context);

  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - REVIEW'));
  assert.ok(create.bodies[0].includes('description is empty'));
  assert.deepEqual(labels.records.added, [['Eagles-i:review']]);
});
