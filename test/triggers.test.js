'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { handleIssueComment } = require('../app');
const {
  API,
  OWNER,
  REPO,
  PR,
  SHA,
  file,
  testFile,
  makeContext,
  makeCommentContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
  mockPermission,
  mockPullGet,
  run,
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

function quietChecks() {
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
}

test('/eagles-i review by a writer runs the full review', async () => {
  mockPermission('writer', 'write');
  mockPullGet();
  mockFiles([[file(), testFile()]]);
  quietChecks();
  mockListComments([]);
  const create = mockCommentCreate(41);
  const labels = mockLabels();

  await handleIssueComment(makeCommentContext({ commenter: 'writer' }));

  assert.equal(create.bodies.length, 1);
  assert.ok(create.bodies[0].startsWith('<!-- eagles-i -->'));
  assert.ok(create.bodies[0].includes('Commit: `' + SHA + '`'));
  assert.deepEqual(labels.records.added, [['Eagles-i:rules-only']]);
});

test('/eagles-i review by a reader gets a short note and no review', async () => {
  mockPermission('fan', 'read');
  const create = mockCommentCreate(42);

  await handleIssueComment(makeCommentContext({ body: '/eagles-i review', commenter: 'fan' }));

  assert.equal(create.bodies.length, 1);
  assert.ok(create.bodies[0].includes('write or admin access'));
  assert.ok(!create.bodies[0].includes('<!-- eagles-i -->'));
});

test('a comment that does not start with the command is ignored', async () => {
  const create = mockCommentCreate(43);
  await handleIssueComment(makeCommentContext({ body: 'looks good to me' }));
  assert.equal(create.bodies.length, 0);
});

test('a fork PR with 403 on the label still posts the comment and logs it', async () => {
  mockFiles([[file(), testFile()]]);
  quietChecks();
  mockListComments([]);
  const create = mockCommentCreate(44);

  nock(API)
    .persist()
    .post('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/labels')
    .reply(403, { message: 'Resource not accessible by integration' });
  nock(API)
    .persist()
    .delete(/\/repos\/octo\/repo\/issues\/7\/labels\/.*/)
    .reply(403, { message: 'Resource not accessible by integration' });

  const context = makeContext();
  await run(context);

  assert.equal(create.bodies.length, 1, 'comment still posted');
  const warn = context.logs.filter((row) => row.level === 'warn').map((row) => String(row.args[0]));
  assert.ok(warn.some((line) => line.includes('no write permission')));
});

test('a 403 on comment is logged and the review still ends cleanly', async () => {
  mockFiles([[file(), testFile()]]);
  quietChecks();
  nock(API)
    .persist()
    .get('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/comments')
    .query(true)
    .reply(200, []);
  nock(API)
    .persist()
    .post('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/comments')
    .reply(403, { message: 'Resource not accessible by integration' });
  mockLabels();

  const context = makeContext();
  await run(context);

  const errors = context.logs.filter((row) => row.level === 'error').map((row) => String(row.args[0]));
  assert.ok(errors.some((line) => line.includes('comment')));
});

test('a rate limit 403 is logged as a rate limit and the run stops', async () => {
  nock(API)
    .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
    .query(true)
    .reply(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });

  const context = makeContext();
  await run(context);

  const errors = context.logs.filter((row) => row.level === 'error').map((row) => String(row.args[0]));
  assert.ok(errors.some((line) => line.includes('rate limit hit')));
});

test('a 500 on the file list is retried once, then the review runs', async () => {
  nock(API)
    .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
    .query(true)
    .once()
    .reply(500, { message: 'boom' });
  mockFiles([[file(), testFile()]]);
  quietChecks();
  mockListComments([]);
  const create = mockCommentCreate(45);
  mockLabels();

  const context = makeContext();
  await run(context);

  assert.equal(create.bodies.length, 1, 'review ran after the retry');
  const warn = context.logs.filter((row) => row.level === 'warn').map((row) => String(row.args[0]));
  assert.ok(warn.some((line) => line.includes('retrying once')));
});

test('check runs across two pages are both read', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([
    [{ id: 1, name: 'unit', status: 'completed', conclusion: 'success' }],
    [{ id: 2, name: 'e2e', status: 'completed', conclusion: 'failure' }],
  ]);
  mockListComments([]);
  const create = mockCommentCreate(46);
  mockLabels();

  await run(makeContext());

  assert.ok(create.bodies[0].includes('e2e ended with failure'));
  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - REVIEW'));
});

test('the marker comment is edited, never duplicated, on a later push', async () => {
  const existing = { id: 777, body: '<!-- eagles-i -->\n🦅 Eagles-i Review - SAFE\nold' };
  mockFiles([[file(), testFile()]]);
  quietChecks();
  mockListComments([{ id: 1, body: 'a normal comment' }, existing]);
  const create = mockCommentCreate(47);
  const edit = nock(API)
    .patch('/repos/' + OWNER + '/' + REPO + '/issues/comments/777')
    .reply(200, { id: 777, body: '<!-- eagles-i -->' });
  mockLabels();

  await run(makeContext());

  assert.equal(create.bodies.length, 0, 'no second comment');
  assert.ok(edit.isDone(), 'the marker comment was edited');
});
