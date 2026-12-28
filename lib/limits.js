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
});

module.exports = { LIMITS, MB };
