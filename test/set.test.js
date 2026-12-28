'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { collect } = require('./set-runner');

test('the known bad PR set meets the pass line', async () => {
  const report = await collect({ write: false });
  const checks = report.checks;

  assert.equal(checks.ruleCases.caught, checks.ruleCases.total, report.summary);
  assert.equal(checks.badCaught.caught, checks.badCaught.total, report.summary);
  assert.equal(checks.secretsInComments, 0, report.summary);
  assert.ok(checks.maxFalseOnClean <= 1, report.summary);
  assert.ok(checks.aiOnly.caught >= 3, report.summary);
  assert.ok(checks.aiFalseOnClean <= 3, report.summary);
  assert.equal(report.pass, true, report.summary);
});
