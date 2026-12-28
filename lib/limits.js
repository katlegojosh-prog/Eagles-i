'use strict';

/**
 * Every scan limit lives here, in one place.
 * The scan stops as soon as one of these is passed and reports a partial scan.
 */

const MB = 1024 * 1024;

const LIMITS = Object.freeze({
  // Files read from the pull request in one review.
  MAX_FILES: 500,
  // Total bytes of all patch strings in one review.
  MAX_PATCH_BYTES: 5 * MB,
  // One file whose patch is bigger than this is skipped ("over 1 MB").
  MAX_FILE_BYTES: 1 * MB,
  // Findings listed in the comment (the rest are counted, see the log).
  MAX_FINDINGS: 100,
  // Page size for the file list.
  PER_PAGE: 100,
  // Tries per page request before the review gives up.
  MAX_ATTEMPTS: 3,
  // Groq calls one installation may make per UTC day.
  AI_CALLS_PER_INSTALL_DAY: 20,
  // Groq calls the owner key may make per UTC day, across all installations.
  AI_CALLS_PER_OWNER_DAY: 200,
  // One review calls Groq at most twice: the first try and one retry.
  AI_MAX_ATTEMPTS: 2,
  // Minimum wait between AI runs on one repository.
  AI_GAP_MS: 30000,
  // Longest a review waits for the repo gap before it skips the AI pass.
  AI_GAP_MAX_WAIT_MS: 45000,
});

module.exports = { LIMITS, MB };
