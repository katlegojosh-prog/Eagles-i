'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;
const { parseConfig, isIgnored, globToRegExp } = require('../lib/config');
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
} = require('./helpers');

test.afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

test('parseConfig reads the simple two-key form and inline lists', () => {
  const config = parseConfig(
    ['# eagles config', 'ignore:', '  - docs/**', '  - "*.md"', 'max_files: 7'].join('\n')
  );
  assert.deepEqual(config.ignore, ['docs/**', '*.md']);
  assert.equal(config.max_files, 7);

  const inline = parseConfig('ignore: [dist/**, build/**]\nmax_files: 3');
  assert.deepEqual(inline.ignore, ['dist/**', 'build/**']);
  assert.equal(inline.max_files, 3);

  assert.deepEqual(parseConfig('').ignore, []);
  assert.equal(parseConfig('max_files: not-a-number').max_files, null);
});

test('globs match paths, and a bare folder covers what is under it', () => {
  assert.equal(globToRegExp('docs/**').test('docs/a/b.md'), true);
  assert.equal(globToRegExp('*.md').test('README.md'), true);
  assert.equal(globToRegExp('*.md').test('docs/a.md'), false);
  assert.equal(isIgnored('src/a.js', ['src/*.js']), true);
  assert.equal(isIgnored('src/deep/a.js', ['src/*.js']), false);
  assert.equal(isIgnored('vendor/lib/x.js', ['vendor']), true);
  assert.equal(isIgnored('src/a.js', []), false);
});

test('ignore from the default branch skips the file, and max_files comes from the file', async () => {
  mockFiles([
    [
      file({
        filename: 'docs/leak.js',
        patch: '@@ -0,0 +1,1 @@\n+const t = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";',
      }),
      file(),
      testFile(),
    ],
  ]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  mockContents('.eagles-i.yml', 'ignore:\n  - docs/**\nmax_files: 5\n');
  const create = mockCommentCreate(31);
  const labels = mockLabels();

  const context = makeContext();
  context.payload.repository.default_branch = 'main';

  await run(context);

  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - SAFE'), 'ignored file was skipped');
  assert.deepEqual(labels.records.added, [['Eagles-i:rules-only']]);
});

test('a missing .eagles-i.yml means defaults', async () => {
  mockFiles([[file(), testFile()]]);
  mockCheckRuns([[{ id: 1, name: 'ci', status: 'completed', conclusion: 'success' }]]);
  mockListComments([]);
  mockContents('.eagles-i.yml', '', 404);
  const create = mockCommentCreate(32);
  mockLabels();

  const context = makeContext();
  context.payload.repository.default_branch = 'main';

  await run(context);

  assert.ok(create.bodies[0].includes('🦅 Eagles-i Review - SAFE'));
});
