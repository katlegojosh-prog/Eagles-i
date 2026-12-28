'use strict';

/**
 * Read the pull request file list page by page, within the limits.
 *
 * Rules:
 *  - per_page 100, pages in order, never paging past the end for nothing;
 *  - stop as soon as MAX_FILES or MAX_PATCH_BYTES is passed, or the GitHub
 *    rate limit is hit; each of those marks the scan partial;
 *  - retry a failed page with exponential backoff, and honour retry-after
 *    and x-ratelimit-reset when they are present;
 *  - every skipped file is counted by reason, so the comment tells the truth.
 */

const { LIMITS } = require('./limits');
const { isIgnored } = require('./config');
const { isGeneratedOrLock } = require('./paths');

const PARTIAL_TOO_LARGE = 'too large';
const PARTIAL_RATE_LIMIT = 'rate limit';

function byteLength(text) {
  return typeof text === 'string' ? Buffer.byteLength(text, 'utf8') : 0;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function headersOf(error) {
  return (error && error.response && error.response.headers) || {};
}

/** 403 or 429 with no calls left is a rate limit, not a permission problem. */
function isRateLimitError(error) {
  const status = error && error.status;
  if (status !== 403 && status !== 429) return false;
  return String(headersOf(error)['x-ratelimit-remaining'] || '') === '0';
}

/** Wait time from the headers when given, else 200, 400, 800 ms, capped. */
function retryDelayMs(error, attempt) {
  const headers = headersOf(error);
  const retryAfter = Number(headers['retry-after']);
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 5000);

  const reset = Number(headers['x-ratelimit-reset']);
  if (Number.isFinite(reset) && reset > 0) {
    const wait = reset * 1000 - Date.now();
    if (wait > 0) return Math.min(wait, 5000);
  }

  return Math.min(200 * 2 ** attempt, 5000);
}

/** One page. Returns the files, whether another page follows, or a rate limit. */
async function fetchFilesPage({ octokit, owner, repo, pull_number, page, log, limits }) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}/files', {
        owner,
        repo,
        pull_number,
        per_page: limits.PER_PAGE,
        page,
      });
      const files = Array.isArray(response.data) ? response.data : [];
      const link = (response.headers && response.headers.link) || '';
      return { files, hasNext: /rel="next"/.test(link) };
    } catch (error) {
      if (isRateLimitError(error)) {
        log.error('GitHub rate limit hit on list files (page ' + page + ')');
        return { files: [], hasNext: false, rateLimited: true };
      }
      const status = error.status;
      const retryable = status >= 500 || status === 403 || status === 429;
      if (retryable && attempt + 1 < limits.MAX_ATTEMPTS) {
        const delay = retryDelayMs(error, attempt);
        log.warn('GitHub API ' + status + ' on list files, retrying once in ' + delay + ' ms');
        await sleep(delay);
        continue;
      }
      throw error;
    }
  }
}

/**
 * null means the file is scanned. A bucket name means it is skipped and counted.
 * Order matters: an ignored file is never called generated.
 */
function classify(file, ignore, limits) {
  const name = (file && file.filename) || '';
  if (isIgnored(name, ignore)) return 'ignore';
  if (isGeneratedOrLock(name)) return 'generated';
  if (byteLength(file.patch) > limits.MAX_FILE_BYTES) return 'large';
  if (!file.patch && file.status !== 'removed') return 'binary';
  return null;
}

function addPartial(result, reason) {
  if (!result.partial.includes(reason)) result.partial.push(reason);
}

/**
 * Scan the pull request files.
 * Result: { files, seen, reviewed, patchBytes, pages, skipped, partial }.
 * seen is always reviewed + every skipped count, so the coverage line adds up.
 */
async function scanPullRequestFiles({
  octokit,
  owner,
  repo,
  pull_number,
  log,
  ignore = [],
  limits = LIMITS,
}) {
  const result = {
    files: [],
    seen: 0,
    reviewed: 0,
    patchBytes: 0,
    pages: 0,
    skipped: { ignore: 0, generated: 0, binary: 0, large: 0 },
    partial: [],
  };

  let page = 1;
  let more = true;

  while (more) {
    const pageResult = await fetchFilesPage({ octokit, owner, repo, pull_number, page, log, limits });

    if (pageResult.rateLimited) {
      addPartial(result, PARTIAL_RATE_LIMIT);
      break;
    }

    result.pages += 1;

    let stop = false;
    for (const file of pageResult.files) {
      // Only possible if GitHub returns a page bigger than MAX_FILES.
      if (result.seen >= limits.MAX_FILES) {
        addPartial(result, PARTIAL_TOO_LARGE);
        stop = true;
        break;
      }

      const bucket = classify(file, ignore, limits);
      const bytes = bucket ? 0 : byteLength(file.patch);
      if (bytes > 0 && result.patchBytes + bytes > limits.MAX_PATCH_BYTES) {
        addPartial(result, PARTIAL_TOO_LARGE);
        stop = true;
        break;
      }

      // Count the file only after the limits let it through, so that
      // seen = reviewed + skipped on every scan.
      result.seen += 1;
      if (bucket) {
        result.skipped[bucket] += 1;
      } else {
        result.patchBytes += bytes;
        result.files.push(file);
        result.reviewed += 1;
      }
    }

    if (stop) break;

    // The file limit is reached and another page exists: do not fetch it.
    if (result.seen >= limits.MAX_FILES && pageResult.hasNext) {
      addPartial(result, PARTIAL_TOO_LARGE);
      break;
    }

    more = pageResult.hasNext;
    page += 1;
  }

  if (result.partial.length > 0 && log) {
    log.warn('Eagles-i scan partial: ' + result.partial.join(', '));
  }

  return result;
}

module.exports = {
  scanPullRequestFiles,
  fetchFilesPage,
  classify,
  isRateLimitError,
  retryDelayMs,
  byteLength,
  PARTIAL_TOO_LARGE,
  PARTIAL_RATE_LIMIT,
};
