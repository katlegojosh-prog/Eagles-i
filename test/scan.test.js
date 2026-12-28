'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { LIMITS, MB } = require('../lib/limits');
const { scanPullRequestFiles, retryDelayMs, PARTIAL_TOO_LARGE, PARTIAL_RATE_LIMIT } = require('../lib/scan');
const { renderComment, coverageLine, makeFinding } = require('../lib/findings');
const {
  TestOctokit,
  API,
  OWNER,
  REPO,
  PR,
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
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

function octokit() {
  return new TestOctokit({ auth: 'test-token', request: { retries: 0 } });
}

function quietLog() {
  const rows = [];
  return {
    rows,
    info() {},
    warn(message) {
      rows.push(message);
    },
    error(message) {
      rows.push(message);
    },
    debug() {},
  };
}

/** One page, optionally with a next link. Not persistent: it must be used once. */
function mockPage(page, files, hasNext) {
  const headers = hasNext
    ? {
        link:
          '<' + API + '/repos/' + OWNER + '/' + REPO + '/pulls/' + PR +
          '/files?per_page=100&page=' + (page + 1) + '>; rel="next"',
      }
    : {};
  return nock(API)
    .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
    .query((q) => Number(q.per_page) === 100 && Number(q.page || 1) === page)
    .once()
    .reply(200, files, headers);
}

function scan(options = {}) {
  return scanPullRequestFiles({
    octokit: octokit(),
    owner: OWNER,
    repo: REPO,
    pull_number: PR,
    log: quietLog(),
    ignore: [],
    ...options,
  });
}

function many(count, prefix = 'src/f') {
  return Array.from({ length: count }, (_, i) => file({ filename: prefix + i + '.js' }));
}

test('every limit lives in one policy object with the agreed values', () => {
  assert.equal(LIMITS.MAX_FILES, 500);
  assert.equal(LIMITS.MAX_PATCH_BYTES, 5 * MB);
  assert.equal(LIMITS.MAX_FILE_BYTES, 1 * MB);
  assert.equal(LIMITS.MAX_FINDINGS, 100);
  assert.equal(MB, 1024 * 1024);
});

test('more than 50 files are read across pages, not capped at 50', async () => {
  mockPage(1, many(100, 'src/a'), true);
  mockPage(2, many(20, 'src/b'), false);

  const result = await scan();

  assert.equal(result.pages, 2);
  assert.equal(result.seen, 120);
  assert.equal(result.reviewed, 120);
  assert.deepEqual(result.partial, []);
});

test('500 files with another page gives a partial scan and stops before page 6', async () => {
  for (let page = 1; page <= 5; page += 1) mockPage(page, many(100, 'src/p' + page + '-'), true);
  const page6 = mockPage(6, many(1, 'src/late'), false);

  const result = await scan();

  assert.equal(result.pages, 5, 'page 6 was never requested');
  assert.equal(result.seen, 500);
  assert.equal(result.reviewed, 500);
  assert.deepEqual(result.partial, [PARTIAL_TOO_LARGE]);
  assert.equal(page6.isDone(), false, 'the next page was not fetched');
});

test('more than 5 MB of patch text gives a partial scan', async () => {
  const big = (name) =>
    file({
      filename: name,
      additions: 1,
      deletions: 0,
      patch: '@@ -0,0 +1,1 @@\n+' + 'x'.repeat(900 * 1024),
    });
  mockPage(
    1,
    ['data/a.js', 'data/b.js', 'data/c.js', 'data/d.js', 'data/e.js', 'data/f.js'].map(big),
    false
  );

  const result = await scan();

  assert.equal(result.partial.includes(PARTIAL_TOO_LARGE), true);
  assert.equal(result.files.length, 5, 'the file that passes the 5 MB budget is not scanned');
  assert.equal(result.seen, 5, 'only the files that were read are counted');
  assert.equal(result.reviewed + Object.values(result.skipped).reduce((a, b) => a + b, 0), result.seen);
});

test('a rate-limited file list gives a partial scan and writes the partial header', async () => {
  nock(API)
    .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
    .query(true)
    .reply(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  const create = mockCommentCreate(71);
  mockLabels();

  const context = makeContext();
  await run(context);

  assert.equal(create.bodies.length, 1, 'the comment still says what happened');
  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - REVIEW (partial: rate limit · Rules only, AI off)'));
  assert.ok(body.includes('Coverage: 0/0 files reviewed (0%)'));
  assert.ok(body.includes('0 ignore, 0 generated/lock, 0 binary or no patch, 0 over 1 MB'));
  assert.ok(body.includes('partial: rate limit'));
  assert.ok(!body.includes('scan complete'), 'a partial scan never says complete');
  const errors = context.logs.filter((row) => row.level === 'error').map((row) => String(row.args[0]));
  assert.ok(errors.some((line) => line.includes('rate limit hit')));
});

test('skipped files are counted by reason and the coverage percent is correct', async () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  mockFiles([
    [
      file({ filename: 'docs/readme.md', patch: '@@ -1,1 +1,2 @@\n a\n+b' }),
      file({ filename: 'package-lock.json', patch: '@@ -1,1 +1,2 @@\n a\n+"token": "' + secret + '"' }),
      file({ filename: 'dist/bundle.min.js', patch: '@@ -1,1 +1,2 @@\n a\n+var t="' + secret + '"' }),
      file({ filename: 'assets/logo.png', patch: undefined, additions: 0, deletions: 0 }),
      file({ filename: 'data/big.js', patch: '@@ -1,1 +1,2 @@\n a\n+' + 'x'.repeat(MB + 1) }),
      file({ filename: 'src/app.js' }),
      testFile(),
    ],
  ]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  mockContents('.eagles-i.yml', 'ignore:\n  - docs/**\n');
  const create = mockCommentCreate(72);
  mockLabels();

  const oldKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;

  try {
    const context = makeContext();
    context.payload.repository.default_branch = 'main';
    await run(context);
  } finally {
    if (oldKey !== undefined) process.env.GROQ_API_KEY = oldKey;
  }

  const body = create.bodies[0];
  assert.ok(body.includes('🦅 Eagles-i Review - SAFE'), 'no secret from a skipped file is reported');
  assert.ok(
    body.includes(
      'Coverage: 2/7 files reviewed (29%) · skipped: 1 ignore, 2 generated/lock, ' +
        '1 binary or no patch, 1 over 1 MB · scan complete'
    ),
    body
  );
  assert.ok(!body.includes(secret), 'the secret value is never printed');
  assert.ok(body.includes('1 ignore') && body.includes('2 generated/lock'), 'each reason is counted');
  assert.ok(
    body.includes('skipped: 1 ignore, 2 generated/lock, 1 binary or no patch, 1 over 1 MB'),
    'the skipped counts add up to the 5 files that were not reviewed'
  );
});

test('the header names each partial reason, and reasons stack', () => {
  assert.ok(
    renderComment({ verdict: 'REVIEW', findings: [], sha: 'abc', partial: [PARTIAL_TOO_LARGE] })
      .includes('🦅 Eagles-i Review - REVIEW (partial: too large)')
  );
  assert.ok(
    renderComment({ verdict: 'REVIEW', findings: [], sha: 'abc', partial: [PARTIAL_RATE_LIMIT] })
      .includes('🦅 Eagles-i Review - REVIEW (partial: rate limit)')
  );
  assert.ok(
    renderComment({
      verdict: 'REVIEW',
      findings: [],
      sha: 'abc',
      partial: [PARTIAL_TOO_LARGE, PARTIAL_RATE_LIMIT],
    }).includes('🦅 Eagles-i Review - REVIEW (partial: too large, rate limit)')
  );
});

test('the findings list stops at 100 and shows how many are left', () => {
  const findings = Array.from({ length: 105 }, (_, i) =>
    makeFinding('hygiene', 'REVIEW', { file: 'f' + i + '.js', line: 1, code: 'HYG-TEST', title: 'Low ' + i })
  );
  const body = renderComment({ verdict: 'REVIEW', findings, sha: 'abc' });
  const bullets = body.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(bullets.length, 100);
  assert.ok(body.includes('+5 more (see the log)'));

  assert.equal(
    coverageLine({ files: 0, total: 0, ai: false }),
    'Coverage: 0/0 files reviewed (0%) · skipped: 0 ignore, 0 generated/lock, 0 binary or no patch, 0 over 1 MB · scan complete · AI not configured (rules only)'
  );
});

test('a failed page is retried with exponential backoff, and rate-limit headers set the wait', async () => {
  assert.equal(retryDelayMs({ response: { headers: { 'retry-after': '2' } } }, 0), 2000);
  assert.equal(retryDelayMs({ response: { headers: {} } }, 1), 400);
  assert.equal(retryDelayMs({ response: { headers: {} } }, 0), 200);

  const log = quietLog();
  nock(API)
    .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
    .query(true)
    .once()
    .reply(500, { message: 'boom' });
  mockPage(1, many(2), false);

  const result = await scan({ log });

  assert.equal(result.reviewed, 2, 'the retry read the file list');
  assert.ok(log.rows.some((line) => line.includes('retrying once in 200 ms')), log.rows.join('\n'));
});

test('rate-limit reset header is respected without waiting for the clock to pass', () => {
  const soon = Math.floor(Date.now() / 1000) + 2;
  const wait = retryDelayMs({ response: { headers: { 'x-ratelimit-reset': String(soon) } } }, 0);
  assert.ok(wait > 0 && wait <= 5000);

  const longAgo = Math.floor(Date.now() / 1000) - 60;
  assert.equal(retryDelayMs({ response: { headers: { 'x-ratelimit-reset': String(longAgo) } } }, 0), 200);
});
