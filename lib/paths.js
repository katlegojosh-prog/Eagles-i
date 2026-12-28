'use strict';

const TEST_PATH = /(^|\/)(tests?|__tests__|__mocks__|spec|fixtures?)(\/|$)/i;

const CODE_EXTENSIONS = [
  '.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx',
  '.py', '.rb', '.go', '.java', '.php', '.rs', '.cs', '.kt', '.swift', '.sh',
];

const LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock)$/i;

const MINIFIED = /\.min\.(js|css|mjs)$/i;

/** Generated files and lockfiles: named anywhere in the tree, never reviewed. */
const GENERATED_OR_LOCK = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.min\.js$|\.map$/i;

function isTestPath(path) {
  return TEST_PATH.test(String(path || ''));
}

function extensionOf(path) {
  const match = /(\.[A-Za-z0-9]+)$/.exec(String(path || ''));
  return match ? match[1].toLowerCase() : '';
}

function isCodeFile(path) {
  return CODE_EXTENSIONS.includes(extensionOf(path));
}

function isLockfile(path) {
  return LOCKFILES.test(String(path || ''));
}

function isMinified(path) {
  return MINIFIED.test(String(path || ''));
}

/** package-lock.json, yarn.lock, pnpm-lock.yaml, *.min.js and *.map, in any folder. */
function isGeneratedOrLock(path) {
  return GENERATED_OR_LOCK.test(String(path || ''));
}

module.exports = {
  isTestPath,
  extensionOf,
  isCodeFile,
  isLockfile,
  isMinified,
  isGeneratedOrLock,
  CODE_EXTENSIONS,
};
