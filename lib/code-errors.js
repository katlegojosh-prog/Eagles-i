'use strict';

const { makeFinding } = require('./findings');
const { addedLines } = require('./secrets');
const { isCodeFile, isTestPath } = require('./paths');

const RULES = [
  {
    code: 'CODE-CONFLICT',
    title: 'Merge conflict marker left in the file',
    test: (line) => /^(<{7}|={7}|>{7})(\s|$)/.test(line.trim()),
  },
  {
    code: 'CODE-DEBUGGER',
    title: 'Debugger statement left in the code',
    test: (line) => !/^\s*(\/\/|\*|#)/.test(line) && /(^|[^\w.])debugger\s*;?/.test(line),
  },
  {
    code: 'CODE-CATCH',
    title: 'Empty catch block hides the error',
    test: (line) => /catch\s*(\([^)]*\))?\s*\{\s*\}\s*;?/.test(line),
  },
  {
    code: 'CODE-TODO',
    title: 'TODO or FIXME left in the code',
    test: (line) => /\b(TODO|FIXME|HACK)\b/.test(line),
  },
  {
    code: 'CODE-LOG',
    title: 'Log line may print a secret',
    test: (line) =>
      /(console\.(log|info|warn|error|debug)|logger\.\w+)\s*\([^)]*\b(password|passwd|secret|token|api[_-]?key|apikey|private[_-]?key|credential)\b/i.test(
        line
      ),
  },
];

const EMPTY_CATCH_OPEN = /catch\s*(\([^)]*\))?\s*\{\s*$/;

function scanFile(file) {
  const findings = [];
  if (!file || !file.patch) return findings;
  if (isTestPath(file.filename) || !isCodeFile(file.filename)) return findings;
  if (/node_modules\//.test(file.filename)) return findings;

  const lines = addedLines(file);
  for (let i = 0; i < lines.length; i += 1) {
    const { line, content } = lines[i];
    let matched = false;
    for (const rule of RULES) {
      if (rule.test(content)) {
        findings.push(
          makeFinding('code', 'REVIEW', {
            file: file.filename,
            line,
            code: rule.code,
            title: rule.title,
          })
        );
        matched = true;
        break;
      }
    }
    if (matched) continue;
    // A catch whose whole block is the next empty added line.
    if (EMPTY_CATCH_OPEN.test(content)) {
      const next = lines[i + 1];
      if (next && /^\s*\}\s*;?\s*$/.test(next.content)) {
        findings.push(
          makeFinding('code', 'REVIEW', {
            file: file.filename,
            line,
            code: RULES[2].code,
            title: RULES[2].title,
          })
        );
      }
    }
  }

  return findings;
}

function findCodeErrors(files) {
  const findings = [];
  for (const file of files || []) findings.push(...scanFile(file));
  return findings;
}

/**
 * Parse one file. Dependency-free: node:vm parses CommonJS.
 * Module syntax (import/export) is reported as "not checked", not as an error.
 */
function checkSyntax(source, filename) {
  const vm = require('node:vm');
  try {
    new vm.Script(String(source), { filename: filename || 'file.js' });
    return { ok: true, message: null };
  } catch (error) {
    const message = String((error && error.message) || 'parse error');
    if (/Cannot use import statement|Unexpected token 'export'|import\.meta|await is only valid/i.test(message)) {
      return { ok: true, message: null, skipped: true };
    }
    return { ok: false, message };
  }
}

module.exports = { findCodeErrors, checkSyntax, RULES };
