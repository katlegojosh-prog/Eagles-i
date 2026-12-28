'use strict';

const { makeFinding } = require('./findings');
const { addedLines } = require('./secrets');
const { LIMITS } = require('./limits');

const DEFAULT_MAX_FILES = LIMITS.MAX_FILES;
const MAX_REMOVED_RATIO = 0.6;

const LIFECYCLE_KEY =
  /^\s*"(pre|post)?(install|uninstall|prepare|prepublish|prepublishOnly|prepack|publish|pack|version|shrinkwrap)"\s*:/;

const REMOTE_PIPE = /\b(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|k)?sh\b/i;

const URL_DEPENDENCY =
  /"[^"]+"\s*:\s*"(?:https?:\/\/|git\+|git:\/\/|github:|git@)[^"]*"/i;

const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/i;
const ENV_TEMPLATE = /\.(example|sample|template|dist)$/i;

function isPackageJson(path) {
  return /(^|\/)package\.json$/i.test(path);
}

function isWorkflow(path) {
  return /^\.github\/workflows\/.+\.ya?ml$/i.test(path);
}

function isEnvFile(path) {
  const name = String(path || '');
  return ENV_FILE.test(name) && !ENV_TEMPLATE.test(name);
}

function scanPackageJson(file, findings) {
  for (const { line, content } of addedLines(file)) {
    if (LIFECYCLE_KEY.test(content)) {
      findings.push(
        makeFinding('risky', 'BLOCK', {
          file: file.filename,
          line,
          code: 'RISK-SCRIPT',
          title: 'Package script that runs automatically was added',
        })
      );
      continue;
    }
    if (REMOTE_PIPE.test(content)) {
      findings.push(
        makeFinding('risky', 'BLOCK', {
          file: file.filename,
          line,
          code: 'RISK-SCRIPT-PIPE',
          title: 'Script pipes a remote download into a shell',
        })
      );
      continue;
    }
    if (URL_DEPENDENCY.test(content)) {
      findings.push(
        makeFinding('risky', 'REVIEW', {
          file: file.filename,
          line,
          code: 'RISK-URL-DEP',
          title: 'Dependency added from a URL, not a registry version',
        })
      );
    }
  }
}

function scanWorkflow(file, findings) {
  const patchLines = addedLines(file);
  let blocked = false;
  for (const { line, content } of patchLines) {
    if (REMOTE_PIPE.test(content)) {
      blocked = true;
      findings.push(
        makeFinding('risky', 'BLOCK', {
          file: file.filename,
          line,
          code: 'RISK-WF-PIPE',
          title: 'Workflow step pipes a remote download into a shell',
        })
      );
      break;
    }
  }
  if (!blocked) {
    findings.push(
      makeFinding('risky', 'REVIEW', {
        file: file.filename,
        code: 'RISK-WF',
        title: 'Workflow file changed (check what it runs)',
      })
    );
  }
}

/**
 * Risky changes. maxFiles comes from .eagles-i.yml when it sets max_files.
 */
function findRiskyChanges(files, options = {}) {
  const maxFiles = Number(options.maxFiles) > 0 ? Number(options.maxFiles) : DEFAULT_MAX_FILES;
  const findings = [];
  let additions = 0;
  let deletions = 0;

  for (const file of files || []) {
    additions += file.additions || 0;
    deletions += file.deletions || 0;

    if (file.status === 'removed') {
      findings.push(
        makeFinding('risky', 'REVIEW', {
          file: file.filename,
          code: 'RISK-DELETE',
          title: 'Deleted file: ' + file.filename,
        })
      );
      continue;
    }

    if (isEnvFile(file.filename)) {
      findings.push(
        makeFinding('risky', 'REVIEW', {
          file: file.filename,
          code: 'RISK-ENV',
          title: 'Environment file committed',
        })
      );
    }

    if (isPackageJson(file.filename) && file.patch) scanPackageJson(file, findings);
    if (isWorkflow(file.filename) && file.patch) scanWorkflow(file, findings);

    if (!file.patch) {
      findings.push(
        makeFinding('risky', 'REVIEW', {
          file: file.filename,
          code: 'RISK-NOPATCH',
          title: 'Not scanned: no patch (binary or too large)',
        })
      );
    }
  }

  const list = files || [];
  if (list.length > maxFiles) {
    findings.push(
      makeFinding('risky', 'REVIEW', {
        code: 'RISK-FILES',
        title: 'PR changes ' + list.length + ' files (limit ' + maxFiles + ')',
      })
    );
  }

  const changed = additions + deletions;
  if (changed > 0 && deletions / changed > MAX_REMOVED_RATIO) {
    findings.push(
      makeFinding('risky', 'REVIEW', {
        code: 'RISK-RATIO',
        title:
          Math.round((deletions / changed) * 100) +
          '% of changed lines removed (' +
          deletions +
          ' of ' +
          changed +
          ')',
      })
    );
  }

  return findings;
}

/** Kept for the V1 tests and callers. */
function findDeletions(files) {
  return findRiskyChanges(files);
}

module.exports = { findRiskyChanges, findDeletions, DEFAULT_MAX_FILES, MAX_REMOVED_RATIO, isEnvFile, isWorkflow };
