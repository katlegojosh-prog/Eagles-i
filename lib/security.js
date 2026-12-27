'use strict';

const { makeFinding } = require('./findings');
const { addedLines } = require('./secrets');
const { isCodeFile, isTestPath } = require('./paths');

function isComment(line) {
  return /^\s*(\/\/|\/\*|\*|#)/.test(line);
}

const RULES = [
  {
    code: 'SEC-EVAL',
    title: 'eval() or new Function() runs text as code',
    test: (line) => /\beval\s*\(|\bnew\s+Function\s*\(/.test(line),
  },
  {
    code: 'SEC-SHELL',
    title: 'Shell command built from a variable',
    test: (line) =>
      /\b(exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(/.test(line) &&
      /(\+\s*[A-Za-z_$][\w.]*|[A-Za-z_$][\w.]*\s*[,)])/.test(line),
  },
  {
    code: 'SEC-SQL',
    title: 'SQL built by joining strings with a variable',
    test: (line) =>
      /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b/i.test(line) &&
      /['"`]\s*\+|\+\s*[A-Za-z_$]/.test(line) &&
      /\b(WHERE|VALUES|SET|FROM)\b/i.test(line),
  },
  {
    code: 'SEC-HTML',
    title: 'innerHTML or dangerouslySetInnerHTML set from a variable',
    test: (line) =>
      /\.innerHTML\s*=\s*[A-Za-z_$]/.test(line) ||
      /dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:\s*[A-Za-z_$]/.test(line),
  },
  {
    code: 'SEC-HTTP',
    title: 'Plain http:// URL in code',
    test: (line) =>
      !isComment(line) &&
      /http:\/\//i.test(line) &&
      !/http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(line) &&
      !/(w3\.org|xmlns|schemas?\.|purl\.org|example\.com)/i.test(line),
  },
  {
    code: 'SEC-TLS',
    title: 'TLS certificate check disabled',
    test: (line) => /rejectUnauthorized\s*:\s*false/.test(line) || /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/.test(line),
  },
  {
    code: 'SEC-RAND',
    title: 'Math.random used for a token or an id',
    test: (line) =>
      /Math\.random\s*\(/.test(line) &&
      /(token|uuid|nonce|secret|salt|password|session|api[_-]?key|\bid\b)/i.test(line),
  },
];

function scanFile(file) {
  const findings = [];
  if (!file || !file.patch) return findings;
  if (isTestPath(file.filename) || !isCodeFile(file.filename)) return findings;
  if (/node_modules\//.test(file.filename)) return findings;

  for (const { line, content } of addedLines(file)) {
    for (const rule of RULES) {
      if (rule.test(content)) {
        findings.push(
          makeFinding('security', 'REVIEW', {
            file: file.filename,
            line,
            code: rule.code,
            title: rule.title,
          })
        );
        break;
      }
    }
  }

  return findings;
}

function findSecurityPatterns(files) {
  const findings = [];
  for (const file of files || []) findings.push(...scanFile(file));
  return findings;
}

module.exports = { findSecurityPatterns, RULES };
