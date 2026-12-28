'use strict';

/**
 * Eagles-i V3 - one pull request review piece.
 *
 * Flow for pull_request opened / synchronize / reopened / ready_for_review,
 * and for an issue comment that starts with "/eagles-i review":
 *  1. Probot checks the webhook signature (WEBHOOK_SECRET) before we get here.
 *  2. Read .eagles-i.yml from the default branch only, then the PR files page by
 *     page within lib/limits.js, then the check runs.
 *  3. Run the rule checks: secrets, risky changes, code errors, security
 *     patterns, hygiene, failing checks. Then the optional Groq pass, within
 *     the AI budget.
 *  4. Post one comment per PR (edit it on later commits) and set one label.
 *     A partial scan or an incomplete AI pass never votes SAFE.
 */

const MARKER = '<!-- eagles-i -->';

const LABELS = {
  SAFE: 'Eagles-i:safe',
  REVIEW: 'Eagles-i:review',
  BLOCK: 'Eagles-i:block',
  RULES_ONLY: 'Eagles-i:rules-only',
};

/** BLOCK -> block, REVIEW -> review, SAFE -> safe (AI on) or rules-only. */
function labelFor(verdict, aiState) {
  if (verdict === 'BLOCK') return LABELS.BLOCK;
  if (verdict === 'REVIEW') return LABELS.REVIEW;
  return aiState === 'off' ? LABELS.RULES_ONLY : LABELS.SAFE;
}

const { verdictFor, renderComment, makeFinding } = require('./lib/findings');
const { findSecrets } = require('./lib/secrets');
const { findRiskyChanges, findDeletions } = require('./lib/risky');
const { findCodeErrors, checkSyntax } = require('./lib/code-errors');
const { findSecurityPatterns } = require('./lib/security');
const { findHygiene } = require('./lib/hygiene');
const { loadConfig } = require('./lib/config');
const { runAiPass } = require('./lib/ai');
const { runAiReview } = require('./lib/ai-runner');
const { isTestPath } = require('./lib/paths');
const { LIMITS } = require('./lib/limits');
const { scanPullRequestFiles } = require('./lib/scan');
const { createQueue } = require('./lib/queue');

const MAX_SYNTAX_FILES = 15;
const FAILING_CONCLUSIONS = ['failure', 'timed_out', 'action_required'];
const REVIEW_COMMAND = /^\/eagles-i\s+review\b/i;

function findFailingChecks(checkRuns) {
  return (checkRuns || [])
    .filter((run) => FAILING_CONCLUSIONS.includes(String(run.conclusion || '').toLowerCase()))
    .map((run) =>
      makeFinding('checks', 'REVIEW', {
        code: 'CHECK-FAIL',
        title: 'Check ' + run.name + ' ended with ' + run.conclusion,
      })
    );
}

/** Retry once for 5xx errors only. */
async function withRetry(log, label, fn) {
  try {
    return await fn();
  } catch (error) {
    const status = error.status;
    if (status >= 500) {
      log.warn('GitHub API ' + status + ' on ' + label + ', retrying once');
      return await fn();
    }
    throw error;
  }
}

function logApiError(log, label, error) {
  const status = error.status;
  if (status === 403 || status === 429) {
    const remaining = error.response && error.response.headers
      ? error.response.headers['x-ratelimit-remaining']
      : undefined;
    if (remaining === '0') {
      log.error('GitHub rate limit hit on ' + label + ': ' + error.message);
    } else {
      log.error('GitHub refused ' + label + ' (' + status + '): ' + error.message);
    }
    return;
  }
  log.error('GitHub API error on ' + label + ' (' + status + '): ' + error.message);
}

async function listPullRequestFiles(octokit, owner, repo, pull_number, log, ignore) {
  return scanPullRequestFiles({ octokit, owner, repo, pull_number, log, ignore });
}

async function listCheckRuns(octokit, owner, repo, ref, log) {
  return withRetry(log, 'list check runs', () =>
    octokit.paginate(octokit.rest.checks.listForRef, {
      owner,
      repo,
      ref,
      per_page: 100,
    })
  );
}

async function findExistingComment(octokit, owner, repo, issue_number, log) {
  const comments = await withRetry(log, 'list comments', () =>
    octokit.paginate(octokit.rest.issues.listComments, {
      owner,
      repo,
      issue_number,
      per_page: 100,
    })
  );
  return comments.find((comment) => (comment.body || '').includes(MARKER)) || null;
}

/** One comment per PR: edit the marker comment, else create it. */
async function upsertComment(octokit, owner, repo, issue_number, body, log) {
  const base = { owner, repo, issue_number };

  const post = async () => {
    const existing = await findExistingComment(octokit, owner, repo, issue_number, log);
    if (existing) {
      return octokit.rest.issues.updateComment({ ...base, comment_id: existing.id, body });
    }
    const created = await octokit.rest.issues.createComment({ ...base, body });
    log.info('Created Eagles-i comment on #' + issue_number);
    return created;
  };

  try {
    return await post();
  } catch (error) {
    if (error.status >= 500) {
      log.warn('GitHub API ' + error.status + ' on comment, retrying once');
      // Look again before the retry: never post twice on retry.
      return await post();
    }
    throw error;
  }
}

async function removeLabelQuietly(octokit, owner, repo, issue_number, name, log) {
  try {
    await octokit.rest.issues.removeLabel({ owner, repo, issue_number, name });
  } catch (error) {
    if (error.status === 404) return; // label was not on the PR
    if (error.status === 403) {
      log.warn('Cannot remove label ' + name + ' (no write permission, e.g. fork PR)');
      return;
    }
    throw error;
  }
}

async function addLabel(octokit, owner, repo, issue_number, name, log) {
  const add = () => octokit.rest.issues.addLabels({ owner, repo, issue_number, labels: [name] });
  try {
    return await add();
  } catch (error) {
    if (error.status === 422) {
      try {
        await octokit.rest.issues.createLabel({ owner, repo, name, color: 'ededed' });
      } catch (createError) {
        if (createError.status !== 422) throw createError;
      }
      return await add();
    }
    if (error.status === 403) {
      log.warn('Cannot add label ' + name + ' (no write permission, e.g. fork PR)');
      return;
    }
    throw error;
  }
}

async function setVerdictLabel(octokit, owner, repo, issue_number, target, log) {
  await addLabel(octokit, owner, repo, issue_number, target, log);
  for (const other of Object.values(LABELS)) {
    if (other !== target) {
      await removeLabelQuietly(octokit, owner, repo, issue_number, other, log);
    }
  }
}

/**
 * Read the changed .js/.cjs/.mjs files at the head sha and parse them.
 * A read error is logged and skipped: reads must never stop the review.
 */
async function syntaxFindings(octokit, owner, repo, sha, files, log) {
  const findings = [];
  const targets = (files || [])
    .filter(
      (file) =>
        file.patch &&
        file.status !== 'removed' &&
        !isTestPath(file.filename) &&
        /\.(c|m)?js$/i.test(file.filename) &&
        !/node_modules\//.test(file.filename)
    )
    .slice(0, MAX_SYNTAX_FILES);

  for (const file of targets) {
    let source;
    try {
      const response = await withRetry(log, 'read contents', () =>
        octokit.rest.repos.getContent({ owner, repo, path: file.filename, ref: sha })
      );
      const data = response && response.data;
      if (!data || Array.isArray(data) || !data.content) continue;
      source = Buffer.from(data.content, 'base64').toString('utf8');
    } catch (error) {
      log.debug('Syntax check skipped for ' + file.filename + ': ' + (error.message || 'read failed'));
      continue;
    }

    const result = checkSyntax(source, file.filename);
    if (!result.ok) {
      findings.push(
        makeFinding('code', 'REVIEW', {
          file: file.filename,
          code: 'CODE-SYNTAX',
          title: 'Syntax error: ' + result.message,
        })
      );
    }
  }

  return findings;
}

function repoParts(context) {
  const payload = context.payload;
  return {
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    defaultBranch: payload.repository.default_branch,
  };
}

/** The AI budget is per installation; fall back to the owner for old payloads. */
function installationIdOf(context) {
  const payload = context.payload;
  if (payload.installation && payload.installation.id !== undefined) {
    return payload.installation.id;
  }
  return (payload.repository.owner && payload.repository.owner.login) || 'owner';
}

/** Run every check, then post the one comment and set the label. */
async function reviewPullRequest(context, { number, sha, body, env = process.env, aiRuntime, beforePost } = {}) {
  const log = context.log;
  const octokit = context.octokit;
  const { owner, repo, defaultBranch } = repoParts(context);

  log.info('Eagles-i review for ' + owner + '/' + repo + '#' + number + ' at ' + sha);

  const config = await loadConfig(octokit, owner, repo, defaultBranch, log);

  let scan;
  try {
    scan = await listPullRequestFiles(octokit, owner, repo, number, log, config.ignore);
  } catch (error) {
    logApiError(log, 'list files', error);
    return;
  }

  const files = scan.files;
  const aiApiKey = env && env.GROQ_API_KEY;

  let checkRuns = [];
  try {
    checkRuns = await listCheckRuns(octokit, owner, repo, sha, log);
  } catch (error) {
    logApiError(log, 'list check runs', error);
  }

  const findings = [
    ...findSecrets(files),
    ...findRiskyChanges(files, { maxFiles: config.max_files || LIMITS.MAX_FILES }),
    ...findCodeErrors(files),
    ...findSecurityPatterns(files),
    ...(await syntaxFindings(octokit, owner, repo, sha, files, log)),
    ...findHygiene({ files, body }),
    ...findFailingChecks(checkRuns),
  ];

  let ai = { state: 'off', reason: 'not configured', findings: [] };
  if (aiApiKey) {
    ai = await runAiReview({
      apiKey: aiApiKey,
      files,
      existing: findings,
      log,
      installationId: installationIdOf(context),
      repoKey: owner + '/' + repo,
      ...(aiRuntime || {}),
    });
    findings.push(...(ai.findings || []));
  }

  // A partial scan or an incomplete AI pass is never SAFE.
  let verdict = verdictFor(findings);
  if (scan.partial.length > 0 && verdict === 'SAFE') verdict = 'REVIEW';
  if (ai.state === 'incomplete' && verdict === 'SAFE') verdict = 'REVIEW';

  const coverage = {
    files: scan.reviewed,
    total: scan.seen,
    ignored: scan.skipped.ignore,
    generated: scan.skipped.generated,
    binary: scan.skipped.binary,
    large: scan.skipped.large,
    partial: scan.partial,
    aiState: ai.state,
    aiReason: ai.reason,
  };

  const commentBody = renderComment({
    verdict,
    findings,
    sha,
    marker: MARKER,
    coverage,
    partial: scan.partial,
    aiState: ai.state,
  });

  // A stale review never lands: the queue checks the PR head before posting.
  if (beforePost) {
    const stillCurrent = await beforePost();
    if (!stillCurrent) {
      log.info('Eagles-i review for #' + number + ' at ' + sha + ' is stale, nothing posted');
      return { verdict, findings, coverage, partial: scan.partial, ai, posted: false };
    }
  }

  try {
    await upsertComment(octokit, owner, repo, number, commentBody, log);
  } catch (error) {
    logApiError(log, 'comment', error);
  }

  try {
    await setVerdictLabel(octokit, owner, repo, number, labelFor(verdict, ai.state), log);
  } catch (error) {
    logApiError(log, 'label', error);
  }

  log.info('Eagles-i verdict for #' + number + ': ' + verdict);
  return { verdict, findings, coverage, partial: scan.partial, ai };
}

/**
 * True when the PR head is still the SHA this review scanned.
 * A failed read also stops the post: a stale comment must never land.
 */
async function headStillCurrent(octokit, owner, repo, number, sha, log) {
  try {
    const response = await withRetry(log, 'get pull request head', () =>
      octokit.rest.pulls.get({ owner, repo, pull_number: number })
    );
    const head = response && response.data && response.data.head ? response.data.head.sha : null;
    if (head && head !== sha) {
      log.info('Eagles-i skips the comment on #' + number + ': head moved from ' + sha + ' to ' + head);
      return false;
    }
    return true;
  } catch (error) {
    log.warn('Head check failed on #' + number + '; comment skipped: ' + error.message);
    return false;
  }
}

/** One worker for the process: one review runs, one waits per PR. */
const reviewQueue = createQueue({
  run: (job) => job.start(),
  onError: (error, job) => {
    const log = job && job.task && job.task.log;
    if (log) log.error('Eagles-i review failed for ' + job.key + ': ' + error.message);
  },
});

/** Queue one review for a PR, so a newer push replaces a waiting one. */
function queueReview(context, { number, sha, body }) {
  const { owner, repo } = repoParts(context);
  const log = context.log;
  return reviewQueue.submit(owner + '/' + repo + '#' + number, {
    log,
    sha,
    start: () =>
      reviewPullRequest(context, {
        number,
        sha,
        body,
        beforePost: () => headStillCurrent(context.octokit, owner, repo, number, sha, log),
      }),
  });
}

/** The webhook path: queue the review instead of running it inline. */
function handlePullRequestQueued(context) {
  const pull = context.payload.pull_request;
  return queueReview(context, {
    number: pull.number,
    sha: pull.head.sha,
    body: pull.body,
  });
}

async function handlePullRequest(context) {
  const pull = context.payload.pull_request;
  return reviewPullRequest(context, {
    number: pull.number,
    sha: pull.head.sha,
    body: pull.body,
  });
}

/** "/eagles-i review": writers and admins only, short note for anyone else. */
async function handleIssueComment(context) {
  const payload = context.payload;
  if (!payload.issue || !payload.issue.pull_request) return;

  const text = String((payload.comment && payload.comment.body) || '').trim();
  if (!REVIEW_COMMAND.test(text)) return;

  const user = payload.comment && payload.comment.user;
  if (user && user.type === 'Bot') return;

  const log = context.log;
  const octokit = context.octokit;
  const { owner, repo } = repoParts(context);
  const number = payload.issue.number;
  const username = user && user.login;

  let permission = '';
  try {
    const response = await octokit.rest.repos.getCollaboratorPermissionLevel({
      owner,
      repo,
      username,
    });
    permission = response && response.data ? response.data.permission : '';
  } catch (error) {
    logApiError(log, 'read comment permission', error);
  }

  if (permission !== 'admin' && permission !== 'write') {
    try {
      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: number,
        body:
          'Eagles-i needs write or admin access to run a review. ' +
          'This command was ignored for @' +
          username +
          '.',
      });
    } catch (error) {
      logApiError(log, 'comment reply', error);
    }
    return;
  }

  let pull;
  try {
    const response = await withRetry(log, 'get pull request', () =>
      octokit.rest.pulls.get({ owner, repo, pull_number: number })
    );
    pull = response && response.data;
  } catch (error) {
    logApiError(log, 'get pull request', error);
    return;
  }

  return reviewPullRequest(context, {
    number,
    sha: pull.head.sha,
    body: pull.body,
  });
}

/** Kept for the V1 callers and tests. */
function buildCommentBody({ verdict, findings, sha }) {
  return renderComment({ verdict, findings, sha, marker: MARKER });
}

module.exports = (app) => {
  app.on(
    [
      'pull_request.opened',
      'pull_request.synchronize',
      'pull_request.reopened',
      'pull_request.ready_for_review',
    ],
    handlePullRequestQueued
  );
  app.on('issue_comment.created', handleIssueComment);
};

// Exposed for the tests.
module.exports.handlePullRequest = handlePullRequest;
module.exports.handlePullRequestQueued = handlePullRequestQueued;
module.exports.handleIssueComment = handleIssueComment;
module.exports.reviewPullRequest = reviewPullRequest;
module.exports.labelFor = labelFor;
module.exports.findSecrets = findSecrets;
module.exports.findDeletions = findDeletions;
module.exports.findRiskyChanges = findRiskyChanges;
module.exports.findCodeErrors = findCodeErrors;
module.exports.findSecurityPatterns = findSecurityPatterns;
module.exports.findHygiene = findHygiene;
module.exports.findFailingChecks = findFailingChecks;
module.exports.checkSyntax = checkSyntax;
module.exports.buildCommentBody = buildCommentBody;
module.exports.runAiPass = runAiPass;
module.exports.queueReview = queueReview;
module.exports.reviewQueue = reviewQueue;
module.exports.headStillCurrent = headStillCurrent;
module.exports.MARKER = MARKER;
module.exports.LABELS = LABELS;
