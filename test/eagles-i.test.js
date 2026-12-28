'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const {
  API,
  PR,
  MARKER,
  LABELS,
  file,
  testFile,
  checkRun,
  makeContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
  mockCommentEdit,
  run,
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

test('safe PR: posts a SAFE comment and adds Eagles-i:rules-only, no previous comment', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]); // no previous comment on first run
  const create = mockCommentCreate(101);
  const labels = mockLabels();

  await run(makeContext());

  assert.equal(create.bodies.length, 1);
  const body = create.bodies[0];
  assert.ok(body.startsWith(MARKER));
  assert.ok(body.includes('🦅 Eagles-i Review - SAFE'));
  assert.ok(body.includes('Commit: `'));
  assert.deepEqual(labels.records.added, [[LABELS.RULES_ONLY]], 'no AI key means the rules-only label');
  assert.ok(create.scope.isDone(), 'comment create was called');
});

test('secret PR: fake ghp_ token in an added line gives BLOCK even with a deleted file and a failed check', async () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  mockFiles([
    [
      file({
        filename: 'config/prod.env',
        patch: '@@ -0,0 +1,2 @@\n+const x = 1;\n+TOKEN=' + secret,
      }),
      file({ filename: 'docs/old.md', status: 'removed', additions: 0, deletions: 5, patch: undefined }),
    ],
  ]);
  mockCheckRuns([[checkRun({ name: 'tests', conclusion: 'failure' })]]);
  mockListComments([]);
  const create = mockCommentCreate(202);
  const labels = mockLabels();

  await run(makeContext());

  assert.equal(create.bodies.length, 1);
  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('config/prod.env:2'), 'finding names file and line');
  assert.ok(!body.includes('Deleted file'), 'secret wins: deletion is not the verdict');
  assert.deepEqual(labels.records.added, [[LABELS.BLOCK]]);
});

test('fix PR: removing the secret edits the SAME comment and switches the label to rules-only', async () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const existingComment = { id: 555, body: MARKER + '\n🦅 Eagles-i Review - BLOCK\nold' };

  // First run: secret present -> BLOCK.
  mockFiles([
    [
      file({ filename: 'src/secret.js', patch: '@@ -0,0 +1,1 @@\n+const token = "' + secret + '";' }),
      testFile(),
    ],
  ]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([existingComment]);
  const firstEdit = mockCommentEdit(555);
  const firstLabels = mockLabels({ existing: [LABELS.RULES_ONLY] });

  await run(makeContext());
  assert.equal(firstEdit.bodies.length, 1);
  assert.ok(firstEdit.bodies[0].includes('BLOCK'));
  assert.deepEqual(firstLabels.records.added, [[LABELS.BLOCK]]);
  assert.ok(firstLabels.records.removed.includes(LABELS.RULES_ONLY));

  nock.cleanAll();

  // Second run: same PR, secret removed -> SAFE, same comment edited, no new comment.
  mockFiles([
    [file({ filename: 'src/secret.js', patch: '@@ -0,0 +1,1 @@\n+const value = readValueFromEnv();' }), testFile()],
  ]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([{ ...existingComment, body: firstEdit.bodies[0] }]);
  const create = mockCommentCreate(999); // must NOT be used
  const secondEdit = mockCommentEdit(555);
  const secondLabels = mockLabels({ existing: [LABELS.BLOCK] });

  await run(makeContext());

  assert.equal(secondEdit.bodies.length, 1, 'same comment edited');
  assert.ok(secondEdit.bodies[0].includes('🦅 Eagles-i Review - SAFE'));
  assert.equal(create.bodies.length, 0, 'no second comment posted');
  assert.deepEqual(secondLabels.records.added, [[LABELS.RULES_ONLY]]);
  assert.ok(secondLabels.records.removed.includes(LABELS.BLOCK));
});

test('label already exists: addLabel returns 422, label is created (422 means it exists) and added again', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(303);

  // First addLabels call -> 422, second -> 200. createLabel -> 422 (already exists).
  nock(API)
    .post('/repos/octo/repo/issues/7/labels')
    .once()
    .reply(422, { message: 'Validation Failed' });
  nock(API)
    .post('/repos/octo/repo/labels')
    .once()
    .reply(422, { message: 'Validation Failed' });
  const added = [];
  nock(API)
    .post('/repos/octo/repo/issues/7/labels', (body) => {
      added.push(body.labels);
      return true;
    })
    .once()
    .reply(200, [{ name: 'Eagles-i:rules-only' }]);
  nock(API)
    .delete(/\/repos\/octo\/repo\/issues\/7\/labels\/.*/)
    .twice()
    .reply(404, { message: 'Label does not exist' });

  await run(makeContext());

  assert.deepEqual(added, [[LABELS.RULES_ONLY]]);
  assert.equal(create.bodies.length, 1);
  assert.ok(create.scope.isDone(), 'comment was posted');
});

test('failing check run gives REVIEW and the review label', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([
    [checkRun({ name: 'lint', conclusion: 'timed_out' }), checkRun({ name: 'e2e', conclusion: 'action_required' })],
  ]);
  mockListComments([]);
  const create = mockCommentCreate(404);
  const labels = mockLabels();

  await run(makeContext());

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - REVIEW'));
  assert.ok(body.includes('lint') && body.includes('timed_out'));
  assert.ok(body.includes('e2e') && body.includes('action_required'));
  assert.deepEqual(labels.records.added, [[LABELS.REVIEW]]);
});

test('deleted file gives REVIEW', async () => {
  mockFiles([
    [
      file({ filename: 'src/keep.js' }),
      file({ filename: 'src/gone.js', status: 'removed', additions: 0, deletions: 10, patch: undefined }),
    ],
  ]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(505);
  const labels = mockLabels();

  await run(makeContext());

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - REVIEW'));
  assert.ok(body.includes('Deleted file: src/gone.js'));
  assert.deepEqual(labels.records.added, [[LABELS.REVIEW]]);
});

test('multiple pages of files are all read (secret on page 2 is found)', async () => {
  const secret = 'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';
  const page1 = Array.from({ length: 100 }, (_, i) =>
    file({ filename: 'src/file' + i + '.js' })
  );
  const page2 = [
    file({ filename: 'src/leak.js', patch: '@@ -0,0 +1,1 @@\n+pat = "' + secret + '"' }),
  ];
  mockFiles([page1, page2]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(606);
  const labels = mockLabels();

  await run(makeContext());

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('src/leak.js:1'));
  assert.deepEqual(labels.records.added, [[LABELS.BLOCK]]);
});

test('dummy values and tests/ paths are skipped', async () => {
  mockFiles([
    [
      file({
        filename: 'src/config.js',
        patch:
          '@@ -0,0 +1,3 @@\n+const token = "changeme";\n+api_key=xxxxxxxx\n+password: example123',
      }),
      file({
        filename: 'tests/fixtures.test.js',
        patch: '@@ -0,0 +1,1 @@\n+const k = "ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4";',
      }),
    ],
  ]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(707);
  const labels = mockLabels();

  await run(makeContext());

  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - SAFE'));
  assert.deepEqual(labels.records.added, [[LABELS.RULES_ONLY]]);
});

test('other secret patterns are found (AKIA, xoxb-, sk_live, JWT, private key, token=value)', async () => {
  const lines = [
    'const aws = "AKIA' + 'IOSFODNN7REALKEY1";',
    'slack = "xoxb-' + '123456789012-abcdefghijkl";',
    'stripe = "sk_live_' + '51AbCdEfGhIjKlMnOpQr";',
    'jwt = "eyJ' + 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc' + 'defGHIJKLmnop";',
    '-----BEGIN RSA PRIVATE KEY-----',
    'const db_password = "S3cr3tP@ssw0rd!";',
  ];
  mockFiles([
    [
      file({
        filename: 'src/leaks.js',
        patch: '@@ -0,0 +1,' + lines.length + ' @@\n' + lines.map((l) => '+' + l).join('\n'),
      }),
    ],
  ]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(808);
  mockLabels();

  await run(makeContext());

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - BLOCK'));
  assert.ok(body.includes('AKIA'));
  assert.ok(body.includes('xoxb-'));
  assert.ok(body.includes('sk_live'));
  assert.ok(body.includes('eyJ'));
  assert.ok(body.includes('private key block'));
  assert.ok(body.includes('secret-like assignment'));
});

test('a PR over 50 files is fully scanned across pages, with no 50-file cap', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) =>
    file({ filename: 'src/f' + i + '.js', patch: '@@ -1,1 +1,2 @@\n a\n+b' })
  );
  const page2 = Array.from({ length: 20 }, (_, i) =>
    file({ filename: 'src/g' + i + '.js', patch: '@@ -1,1 +1,2 @@\n a\n+b' })
  );
  mockFiles([page1, page2]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  const create = mockCommentCreate(909);
  const labels = mockLabels();

  await run(makeContext());

  const body = create.bodies[0];
  assert.ok(body.includes('120/120 files reviewed (100%)'), 'every file was reviewed');
  assert.ok(body.includes('scan complete'), 'the scan is complete');
  assert.ok(!body.includes('partial:'), 'no partial reason');
  assert.deepEqual(labels.records.added, [[LABELS.REVIEW]]);
});
