'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const helpers = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

test('a newer push replaces the queued job', async () => {
  delete require.cache[require.resolve('../lib/queue')];
  const { createQueue } = require('../lib/queue');

  const started = [];
  const queue = createQueue({
    run: (task) => {
      started.push(task.id);
      return new Promise((resolve) => {
        setTimeout(() => resolve(task.id), 10);
      });
    },
  });

  const first = queue.submit('key-1', { id: 'first', log: { info() {}, warn() {}, error() {}, debug() {} } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['first'], 'the first job is running');

  const second = queue.submit('key-1', { id: 'second', log: { info() {}, warn() {}, error() {}, debug() {} } });
  const third = queue.submit('key-1', { id: 'third', log: { info() {}, warn() {}, error() {}, debug() {} } });

  const results = await Promise.all([first, second, third]);

  assert.deepEqual(started, ['first', 'third'], 'the second job was replaced and never ran');
  assert.equal(results[0], 'first');
  assert.deepEqual(results[1], { replaced: true });
  assert.equal(results[2], 'third');
});

test('a review whose head moved skips the comment', async () => {
  const { handlePullRequestQueued } = require('../app');

  nock.cleanAll();
  helpers.mockFiles([[helpers.file()]]);
  helpers.mockCheckRuns([[helpers.checkRun()]]);
  helpers.mockListComments([]);
  const create = helpers.mockCommentCreate(900);
  const labels = helpers.mockLabels();

  // The PR head moved to a different sha.
  const newSha = 'b'.repeat(40);
  nock(helpers.API)
    .get('/repos/' + helpers.OWNER + '/' + helpers.REPO + '/pulls/' + helpers.PR)
    .reply(200, { number: helpers.PR, head: { sha: newSha }, body: 'desc' });

  const context = helpers.makeContext();
  const result = await handlePullRequestQueued(context);

  assert.equal(result.posted, false, 'the review did not post');
  assert.equal(create.bodies.length, 0, 'no comment was created');
  assert.deepEqual(labels.records.added, [], 'no label was set');
  nock.cleanAll();
});

test('a second review edits the comment and never posts twice', async () => {
  const { handlePullRequestQueued } = require('../app');

  nock.cleanAll();
  // First review: no comment yet.
  helpers.mockFiles([[helpers.file()]]);
  helpers.mockCheckRuns([[helpers.checkRun()]]);
  helpers.mockListComments([]);
  const create = helpers.mockCommentCreate(999);
  helpers.mockLabels();
  helpers.mockPullGet(helpers.SHA);

  const context1 = helpers.makeContext();
  await handlePullRequestQueued(context1);
  assert.equal(create.bodies.length, 1, 'one comment created on the first run');

  nock.cleanAll();

  // Second review: the marker comment exists, so it is edited.
  helpers.mockFiles([[helpers.file()]]);
  helpers.mockCheckRuns([[helpers.checkRun()]]);
  helpers.mockListComments([{ id: 999, body: helpers.MARKER + '\\nold' }]);
  const create2 = helpers.mockCommentCreate(1000); // must never be used
  const edit = helpers.mockCommentEdit(999);
  helpers.mockLabels();
  helpers.mockPullGet(helpers.SHA);

  const context2 = helpers.makeContext();
  await handlePullRequestQueued(context2);

  assert.equal(edit.bodies.length, 1, 'the existing comment was edited');
  assert.equal(create2.bodies.length, 0, 'no second comment was posted');
  nock.cleanAll();
});
