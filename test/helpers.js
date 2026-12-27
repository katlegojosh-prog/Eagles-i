'use strict';

const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { Octokit } = require('@octokit/core');
const { paginateRest } = require('@octokit/plugin-paginate-rest');
const { legacyRestEndpointMethods } = require('@octokit/plugin-rest-endpoint-methods');

// The same REST surface Probot gives the app, without Probot's throttling plugin.
const TestOctokit = Octokit.plugin(paginateRest, legacyRestEndpointMethods);
const { handlePullRequest, MARKER, LABELS } = require('../app');

const API = 'https://api.github.com';
nock.disableNetConnect();
const OWNER = 'octo';
const REPO = 'repo';
const PR = 7;
const SHA = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

function file(overrides = {}) {
  return {
    sha: 'f'.repeat(40),
    filename: 'src/app.js',
    status: 'modified',
    additions: 1,
    deletions: 0,
    changes: 1,
    patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;',
    ...overrides,
  };
}

function checkRun(overrides = {}) {
  return { id: 1, name: 'ci/build', status: 'completed', conclusion: 'success', ...overrides };
}

function makeContext(sha = SHA) {
  const logs = [];
  const logger = (level) => (...args) => logs.push({ level, args });
  return {
    logs,
    payload: {
      action: 'opened',
      pull_request: {
        number: PR,
        head: { sha },
        base: { sha: '0'.repeat(40) },
      },
      repository: {
        name: REPO,
        owner: { login: OWNER },
      },
    },
    octokit: new TestOctokit({
      auth: 'test-token',
      request: { retries: 0 },
    }),
    log: {
      info: logger('info'),
      warn: logger('warn'),
      error: logger('error'),
      debug: logger('debug'),
    },
  };
}

/** Mock GET /pulls/{n}/files across several pages. */
function mockFiles(pages) {
  const scope = nock(API).persist();
  pages.forEach((files, index) => {
    const page = index + 1;
    const headers = {};
    if (page < pages.length) {
      headers.link =
        '<' + API + '/repos/' + OWNER + '/' + REPO + '/pulls/' + PR +
        '/files?per_page=100&page=' + (page + 1) + '>; rel="next"';
    }
    scope
      .get('/repos/' + OWNER + '/' + REPO + '/pulls/' + PR + '/files')
      .query((q) => Number(q.per_page) === 100 && Number(q.page || 1) === page)
      .reply(200, files, headers);
  });
  return scope;
}

/** Mock GET /commits/{sha}/check-runs across several pages. */
function mockCheckRuns(pages) {
  const scope = nock(API).persist();
  pages.forEach((runs, index) => {
    const page = index + 1;
    const headers = {};
    if (page < pages.length) {
      headers.link =
        '<' + API + '/repos/' + OWNER + '/' + REPO + '/commits/' + SHA +
        '/check-runs?per_page=100&page=' + (page + 1) + '>; rel="next"';
    }
    scope
      .get('/repos/' + OWNER + '/' + REPO + '/commits/' + SHA + '/check-runs')
      .query((q) => Number(q.per_page) === 100 && Number(q.page || 1) === page)
      .reply(200, { total_count: runs.length, check_runs: runs }, headers);
  });
  return scope;
}

/** Mock GET /issues/{n}/comments with the given existing comments. */
function mockListComments(comments) {
  return nock(API)
    .persist()
    .get('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/comments')
    .query((q) => Number(q.per_page) === 100 && Number(q.page || 1) === 1)
    .reply(200, comments);
}

/** Mock the label endpoints. Other two labels return 404 (not on the PR). */
function mockLabels({ addStatus = 200, addError = null, existing = [] } = {}) {
  const records = { added: [], created: [], removed: [] };

  const scope = nock(API).persist();

  scope
    .post('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/labels', (body) => {
      records.added.push(body.labels);
      return true;
    })
    .reply(function () {
      if (addError) return [addError.status, addError.body];
      return [addStatus, [{ name: 'x' }]];
    });

  scope
    .post('/repos/' + OWNER + '/' + REPO + '/labels', (body) => {
      records.created.push(body.name);
      return true;
    })
    .reply(201, { name: 'created' });

  scope
    .delete(
      /\/repos\/octo\/repo\/issues\/7\/labels\/.*/
    )
    .reply(function (uri) {
      const name = decodeURIComponent(uri.split('/').pop());
      records.removed.push(name);
      return existing.includes(name) ? [200, []] : [404, { message: 'Label does not exist' }];
    });

  return { scope, records };
}

function mockCommentCreate(id = 999) {
  const bodies = [];
  const scope = nock(API)
    .post('/repos/' + OWNER + '/' + REPO + '/issues/' + PR + '/comments', (body) => {
      bodies.push(body.body);
      return true;
    })
    .reply(201, { id, body: MARKER });
  return { scope, bodies };
}

function mockCommentEdit(id = 999) {
  const bodies = [];
  const scope = nock(API)
    .patch('/repos/' + OWNER + '/' + REPO + '/issues/comments/' + id, (body) => {
      bodies.push(body.body);
      return true;
    })
    .reply(200, { id, body: MARKER });
  return { scope, bodies };
}

async function run(context) {
  await handlePullRequest(context);
}

module.exports = {
  API,
  OWNER,
  REPO,
  PR,
  SHA,
  MARKER,
  LABELS,
  file,
  checkRun,
  makeContext,
  mockFiles,
  mockCheckRuns,
  mockListComments,
  mockLabels,
  mockCommentCreate,
  mockCommentEdit,
  run,
};
