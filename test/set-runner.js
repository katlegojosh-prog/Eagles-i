'use strict';

/**
 * The known bad PR set.
 *
 * Runs every case through the real review path: the rule checks, the verdict,
 * the comment and the AI pass. The Groq call is stubbed with the answers saved
 * in each case file, so the run is free and repeatable.
 *
 * `node test/set-runner.js` writes test/SET.md.
 * `node --test` uses collect() and checks the pass line.
 */

const fs = require('fs');
const path = require('path');
const nockModule = require('nock');
const nock = nockModule.default || nockModule;

const { reviewPullRequest } = require('../app');
const { LIMITS } = require('../lib/limits');
const { createAiPolicy } = require('../lib/ai-budget');
const helpers = require('./helpers');

const SET_DIR = path.join(__dirname, 'fixtures', 'set');
const SET_MD = path.join(__dirname, 'SET.md');

function loadCases() {
  return fs
    .readdirSync(SET_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(SET_DIR, name), 'utf8')));
}

function matches(finding, expected) {
  if (expected.source === 'ai') {
    return finding.category === 'ai' && String(finding.title || '').includes(expected.title);
  }
  if (finding.category === 'ai') return false;
  return finding.code === expected.code && (!expected.file || finding.file === expected.file);
}

function evaluate(item, findings, comment, verdict, aiState) {
  const expected = item.expected || [];
  const caught = expected.every((want) => findings.some((finding) => matches(finding, want)));
  const falseFindings = findings.filter(
    (finding) => !expected.some((want) => matches(finding, want))
  );
  return {
    name: item.name,
    label: item.label,
    category: item.category,
    verdict,
    aiState,
    findings: findings.length,
    caught,
    falseFindings: falseFindings.length,
    aiFindings: findings.filter((finding) => finding.category === 'ai').length,
    comment,
  };
}

function groqStub(aiFindings) {
  const content = JSON.stringify({ findings: aiFindings || [] });
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  });
}

async function runCase(item) {
  nock.cleanAll();
  helpers.mockFiles([item.diff]);
  helpers.mockCheckRuns([[helpers.checkRun()]]);
  helpers.mockListComments([]);
  const create = helpers.mockCommentCreate(900);
  helpers.mockLabels();

  const context = helpers.makeContext();
  context.payload.installation = { id: 'set' };

  const result = await reviewPullRequest(context, {
    number: helpers.PR,
    sha: helpers.SHA,
    body: 'A labelled test case',
    env: { GROQ_API_KEY: 'set-test' },
    aiRuntime: {
      policy: createAiPolicy({ limits: { ...LIMITS, AI_GAP_MS: 0 } }),
      fetchImpl: groqStub(item.aiFindings),
      sleep: async () => {},
    },
  });

  return evaluate(
    item,
    result.findings || [],
    create.bodies[0] || '',
    result.verdict,
    result.ai ? result.ai.state : 'unknown'
  );
}

function checksFor(rows, cases) {
  const ruleCases = cases.filter((item) => (item.expected || []).some((want) => want.source === 'rules'));
  const aiOnly = cases.filter((item) => item.category === 'ai-only');
  const bad = cases.filter((item) => item.label === 'bad');
  const clean = cases.filter((item) => item.label === 'clean');

  const byName = new Map(rows.map((row) => [row.name, row]));
  const ruleCaught = ruleCases.filter((item) => byName.get(item.name).caught).length;
  const aiCaught = aiOnly.filter((item) => byName.get(item.name).caught).length;
  const badCaught = bad.filter((item) => byName.get(item.name).caught).length;

  const secrets = [];
  for (const item of cases) if (item.secret) secrets.push(item.secret);
  const secretsInComments = rows.reduce(
    (sum, row) => sum + secrets.filter((secret) => row.comment.includes(secret)).length,
    0
  );

  const cleanFalse = clean.map((item) => byName.get(item.name).falseFindings);
  const maxFalseOnClean = cleanFalse.length > 0 ? Math.max(...cleanFalse) : 0;
  const aiFalseOnClean = clean.reduce((sum, item) => sum + byName.get(item.name).aiFindings, 0);

  return {
    total: rows.length,
    bad: bad.length,
    clean: clean.length,
    ruleCases: { total: ruleCases.length, caught: ruleCaught },
    badCaught: { total: bad.length, caught: badCaught },
    aiOnly: { total: aiOnly.length, caught: aiCaught },
    secretsInComments,
    maxFalseOnClean,
    aiFalseOnClean,
  };
}

function passes(checks) {
  return (
    checks.ruleCases.total > 0 &&
    checks.ruleCases.caught === checks.ruleCases.total &&
    checks.badCaught.caught === checks.badCaught.total &&
    checks.secretsInComments === 0 &&
    checks.maxFalseOnClean <= 1 &&
    checks.aiOnly.caught >= 3 &&
    checks.aiFalseOnClean <= 3
  );
}

function summaryLine(checks, pass) {
  return (
    'Summary: ' + checks.total + ' cases · ' + checks.bad + ' bad, ' + checks.clean + ' clean · ' +
    'rule cases caught ' + checks.ruleCases.caught + '/' + checks.ruleCases.total + ' · ' +
    'bad cases caught ' + checks.badCaught.caught + '/' + checks.badCaught.total + ' · ' +
    'AI-only caught ' + checks.aiOnly.caught + '/' + checks.aiOnly.total + ' · ' +
    'secret values in comments ' + checks.secretsInComments + ' · ' +
    'AI false findings on clean ' + checks.aiFalseOnClean + ' · ' +
    (pass ? 'PASS' : 'FAIL')
  );
}

function render(rows, checks, pass) {
  const lines = [];
  lines.push('# Eagles-i known bad PR set');
  lines.push('');
  lines.push(summaryLine(checks, pass));
  lines.push('');
  lines.push(
    'The Groq call is stubbed with the answers saved in each case file, so this run is free and repeatable.'
  );
  lines.push(
    'There are only 4 AI-only cases. That is a small sample: this table is a smoke test of the wiring, not proof that the AI pass finds real bugs.'
  );
  lines.push('');
  lines.push('| Case | Label | Verdict | AI state | Findings | Caught | False |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const row of rows) {
    const caught = row.label === 'clean' ? 'clean' : row.caught ? 'caught' : 'missed';
    lines.push(
      '| ' + row.name + ' | ' + row.label + ' | ' + row.verdict + ' | ' + row.aiState + ' | ' +
      row.findings + ' | ' + caught + ' | ' + row.falseFindings + ' |'
    );
  }
  lines.push('');
  lines.push('## Pass line');
  lines.push('');
  lines.push('| Check | Target | Result |');
  lines.push('| --- | --- | --- |');
  lines.push(
    '| Rule cases caught by rule checks | ' + checks.ruleCases.total + ' of ' + checks.ruleCases.total + ' | ' +
      checks.ruleCases.caught + ' of ' + checks.ruleCases.total + ' |'
  );
  lines.push('| Secret values in any comment | 0 | ' + checks.secretsInComments + ' |');
  lines.push('| False findings per clean PR | at most 1 each | worst case ' + checks.maxFalseOnClean + ' |');
  lines.push(
    '| AI-only cases caught | at least 3 of ' + checks.aiOnly.total + ' | ' +
      checks.aiOnly.caught + ' of ' + checks.aiOnly.total + ' |'
  );
  lines.push(
    '| AI false findings across the 15 clean PRs | at most 3 | ' + checks.aiFalseOnClean + ' |'
  );
  lines.push('');
  lines.push(
    'All ' + checks.badCaught.caught + ' of ' + checks.badCaught.total + ' bad PRs are caught. ' +
      'Rule checks catch the ' + checks.ruleCases.total + ' rule cases; the 4 AI-only cases are outside what rule checks can see.'
  );
  lines.push('');
  return lines.join('\n');
}

async function collect({ write = false } = {}) {
  nock.disableNetConnect();
  const cases = loadCases();
  const rows = [];
  for (const item of cases) rows.push(await runCase(item));
  nock.cleanAll();

  const checks = checksFor(rows, cases);
  const pass = passes(checks);
  const markdown = render(rows, checks, pass);
  if (write) fs.writeFileSync(SET_MD, markdown + '\n');
  return { rows, checks, pass, summary: summaryLine(checks, pass), markdown };
}

if (require.main === module) {
  collect({ write: true }).then((report) => {
    console.log(report.summary);
    if (!report.pass) process.exitCode = 1;
  });
}

module.exports = { collect, loadCases, summaryLine };
