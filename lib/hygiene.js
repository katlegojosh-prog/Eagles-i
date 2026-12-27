'use strict';

const { makeFinding } = require('./findings');
const { isCodeFile, isTestPath } = require('./paths');

const MAX_CHANGED_LINES = 1000;

/**
 * PR hygiene and tests.
 * body undefined means "no data", so it is not judged. null or '' is an empty description.
 */
function findHygiene({ files = [], body } = {}) {
  const findings = [];
  const list = files || [];

  if (body === null || (typeof body === 'string' && body.trim() === '')) {
    findings.push(
      makeFinding('hygiene', 'REVIEW', {
        code: 'HYG-DESC',
        title: 'Pull request description is empty',
      })
    );
  }

  const changed = list.reduce((sum, file) => sum + (file.additions || 0) + (file.deletions || 0), 0);
  if (changed > MAX_CHANGED_LINES) {
    findings.push(
      makeFinding('hygiene', 'REVIEW', {
        code: 'HYG-BIG',
        title: 'Large diff: ' + changed + ' changed lines (limit ' + MAX_CHANGED_LINES + ')',
      })
    );
  }

  const codeFiles = list.filter(
    (file) => isCodeFile(file.filename) && !isTestPath(file.filename) && file.status !== 'removed'
  );
  const testChanged = list.some((file) => isTestPath(file.filename));

  if (codeFiles.length > 0 && !testChanged) {
    findings.push(
      makeFinding('hygiene', 'REVIEW', {
        code: 'HYG-TEST',
        title: 'Code changed with no test file change (' + codeFiles.length + ' code file(s))',
      })
    );
  }

  return findings;
}

module.exports = { findHygiene, MAX_CHANGED_LINES };
