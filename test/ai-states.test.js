'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { reviewPullRequest, labelFor, LABELS } = require('../app');
const { LIMITS } = require('../lib/limits');
const { createAiPolicy } = require('../lib/ai-budget');
const { runAiReview } = require('../lib/ai-runner');
const {
  PR,
  SHA,
  file,
  testFile,
  checkRun,
  makeContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

/** A policy with no repo gap, so state tests do not wait. */
function fastPolicy(limits = {}, now = () => 0) {
  return createAiPolicy({ limits: { ...LIMITS, AI_GAP_MS: 0, ...limits }, now });
}

function groq(content = '{"findings":[]}') {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  });
}

function broken() {
  return async () => {
    throw new Error('boom');
  };
}

function mockReview() {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([[checkRun()]]);
  mockListComments([]);
  return mockCommentCreate(1);
}

async function review({ env = {}, aiRuntime } = {}) {
  const context = makeContext();
  return reviewPullRequest(context, {
    number: PR,
    sha: SHA,
    body: 'A description',
    env,
    aiRuntime,
  });
}

test('no AI key: header says Rules only, AI off, coverage states the state, label is rules-only', async () => {
  const create = mockReview();
  const labels = mockLabels({ existing: [LABELS.SAFE, LABELS.REVIEW, LABELS.BLOCK] });

  const result = await review({ env: {} });

  const body = create.bodies[0];
  assert.equal(result.verdict, 'SAFE');
  assert.ok(body.includes('🦅 Eagles-i Review - SAFE (Rules only, AI off)'), body);
  assert.ok(body.includes('AI not configured (rules only)'));
  assert.deepEqual(labels.records.added, [[LABELS.RULES_ONLY]]);
  for (const other of [LABELS.SAFE, LABELS.REVIEW, LABELS.BLOCK]) {
    assert.ok(labels.records.removed.includes(other), 'removed ' + other);
  }
});

test('AI on and clean: header has no AI suffix, coverage says AI pass on, label is safe', async () => {
  const create = mockReview();
  const labels = mockLabels();
  const policy = fastPolicy();

  const result = await review({
    env: { GROQ_API_KEY: 'test-key' },
    aiRuntime: { policy, fetchImpl: groq() },
  });

  const body = create.bodies[0];
  assert.equal(result.verdict, 'SAFE');
  assert.ok(body.includes('🦅 Eagles-i Review - SAFE\n'), body);
  assert.ok(!body.includes('Rules only'), body);
  assert.ok(body.includes('AI pass on'));
  assert.deepEqual(labels.records.added, [[LABELS.SAFE]]);
});

test('AI fails twice: two calls, header REVIEW (AI pass incomplete) and the review label', async () => {
  const create = mockReview();
  const labels = mockLabels();
  let calls = 0;
  const countingBroken = async () => {
    calls += 1;
    throw new Error('boom');
  };

  const result = await review({
    env: { GROQ_API_KEY: 'test-key' },
    aiRuntime: { policy: fastPolicy(), fetchImpl: countingBroken },
  });

  const body = create.bodies[0];
  assert.equal(calls, 2, 'one try and one retry');
  assert.equal(result.verdict, 'REVIEW');
  assert.ok(body.includes('🦅 Eagles-i Review - REVIEW (AI pass incomplete)'), body);
  assert.ok(body.includes('AI pass incomplete (boom)'));
  assert.deepEqual(labels.records.added, [[LABELS.REVIEW]]);
});

test('AI fails once then succeeds: the retry saves the pass, label is safe', async () => {
  const create = mockReview();
  const labels = mockLabels();
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls === 1) throw new Error('timeout');
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) };
  };

  const result = await review({
    env: { GROQ_API_KEY: 'test-key' },
    aiRuntime: { policy: fastPolicy(), fetchImpl: flaky },
  });

  assert.equal(calls, 2);
  assert.equal(result.verdict, 'SAFE');
  assert.ok(create.bodies[0].includes('AI pass on'));
  assert.deepEqual(labels.records.added, [[LABELS.SAFE]]);
});

test('a used-up owner cap switches to rules only: header and label say so', async () => {
  const create = mockReview();
  const labels = mockLabels();
  const policy = fastPolicy({ AI_CALLS_PER_OWNER_DAY: 0 });

  const result = await review({
    env: { GROQ_API_KEY: 'test-key' },
    aiRuntime: { policy, fetchImpl: groq() },
  });

  const body = create.bodies[0];
  assert.equal(result.verdict, 'SAFE');
  assert.ok(body.includes('(Rules only, AI off)'), body);
  assert.ok(body.includes('AI off (daily owner cap, rules only)'));
  assert.deepEqual(labels.records.added, [[LABELS.RULES_ONLY]]);
});

test('install cap: 20 calls a day per installation, then the pass is incomplete', async () => {
  let calls = 0;
  const policy = createAiPolicy({
    limits: { ...LIMITS, AI_CALLS_PER_INSTALL_DAY: 2, AI_GAP_MS: 0 },
    now: () => 0,
  });
  const run = () =>
    runAiReview({
      apiKey: 'k',
      files: [file()],
      log: null,
      installationId: 11,
      repoKey: 'octo/repo',
      policy,
      fetchImpl: async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) };
      },
    });

  assert.equal((await run()).state, 'on');
  assert.equal((await run()).state, 'on');
  const third = await run();
  assert.equal(third.state, 'incomplete');
  assert.equal(third.reason, 'daily installation cap');
  assert.equal(calls, 2, 'no call beyond the cap');
});

test('owner cap: 200 calls a day for the key, then every installation is rules only', async () => {
  let t = 0;
  const policy = createAiPolicy({
    limits: { ...LIMITS, AI_CALLS_PER_OWNER_DAY: 2, AI_GAP_MS: 0 },
    now: () => t,
  });
  const run = (installationId, repoKey) =>
    runAiReview({
      apiKey: 'k',
      files: [file()],
      log: null,
      installationId,
      repoKey,
      policy,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) }),
    });

  assert.equal((await run(1, 'octo/a')).state, 'on');
  assert.equal((await run(2, 'octo/b')).state, 'on');
  assert.equal((await run(3, 'octo/c')).state, 'off');
  assert.equal((await run(1, 'octo/a')).state, 'off', 'the whole key is off, not only the new install');

  t += 24 * 60 * 60 * 1000;
  assert.equal((await run(3, 'octo/c')).state, 'on', 'the next UTC day starts fresh');
});

test('per-repo gap: a second push waits, a third over 45 s is skipped as incomplete', async () => {
  let t = 0;
  const pending = [];
  const sleep = (ms) => new Promise((resolve) => pending.push({ ms, resolve }));
  const policy = createAiPolicy({
    limits: { ...LIMITS, AI_GAP_MS: 30000, AI_GAP_MAX_WAIT_MS: 45000, AI_CALLS_PER_INSTALL_DAY: 100 },
    now: () => t,
  });
  const run = (repoKey, installationId) =>
    runAiReview({
      apiKey: 'k',
      files: [file()],
      log: null,
      installationId,
      repoKey,
      policy,
      sleep,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) }),
    });

  assert.equal((await run('octo/repo', 1)).state, 'on', 'first run needs no wait');

  const second = run('octo/repo', 1);
  const third = run('octo/repo', 1);
  assert.equal(pending[0].ms, 30000, 'the second push waits 30 s');
  assert.equal(pending[1].ms, 30000, 'the third push also waits');

  t += 30000;
  pending[0].resolve();
  assert.equal((await second).state, 'on', 'the second push runs after the gap');

  pending[1].resolve();
  const skipped = await third;
  assert.equal(skipped.state, 'incomplete');
  assert.equal(skipped.reason, 'repo gap', '45 s would be passed, so the pass is skipped');
});

test('the repo gap wait does not hold other repositories', async () => {
  let t = 0;
  const pending = [];
  const sleep = (ms) => new Promise((resolve) => pending.push({ ms, resolve }));
  const policy = createAiPolicy({
    limits: { ...LIMITS, AI_GAP_MS: 30000, AI_GAP_MAX_WAIT_MS: 45000, AI_CALLS_PER_INSTALL_DAY: 100 },
    now: () => t,
  });
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"findings":[]}' } }] }) });
  const run = (repoKey) =>
    runAiReview({ apiKey: 'k', files: [file()], log: null, installationId: 1, repoKey, policy, sleep, fetchImpl });

  await run('octo/repo');
  const waiting = run('octo/repo');
  assert.equal(pending.length, 1, 'the second run is waiting');

  const other = await run('octo/other');
  assert.equal(other.state, 'on', 'another repo is served during the wait');

  let done = false;
  waiting.then(() => {
    done = true;
  });
  await Promise.resolve();
  assert.equal(done, false, 'the first repo is still waiting');

  t += 30000;
  pending[0].resolve();
  assert.equal((await waiting).state, 'on');
});

test('labels follow verdict and AI state', () => {
  assert.equal(labelFor('BLOCK', 'on'), LABELS.BLOCK);
  assert.equal(labelFor('REVIEW', 'incomplete'), LABELS.REVIEW);
  assert.equal(labelFor('SAFE', 'on'), LABELS.SAFE);
  assert.equal(labelFor('SAFE', 'off'), LABELS.RULES_ONLY);
});
