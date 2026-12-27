'use strict';

/**
 * Eagles-i V1 - one pull request review piece.
 *
 * On pull_request opened / synchronize:
 *  1. Probot checks the webhook signature (WEBHOOK_SECRET) before we get here.
 *  2. Read the PR diff (all pages) and the check runs of the head SHA (all pages).
 *  3. Find secrets in added lines, deletions, and failing checks.
 *  4. Post one comment per PR (edit it on later commits) and set one label.
 */

const MARKER = '<!-- eagles-i -->';

const LABELS = {
  SAFE: 'Eagles-i:safe',
  REVIEW: 'Eagles-i:review',
  BLOCK: 'Eagles-i:block',
};

const MAX_FILES = 20;
const MAX_REMOVED_RATIO = 0.6;

// Added lines only, case-insensitive.
const SECRET_PATTERNS = [
  { name: 'GitHub token ghp_', pattern: /ghp_[A-Za-z0-9]{10,}/i },
  { name: 'GitHub token github_pat_', pattern: /github_pat_[A-Za-z0-9_]{10,}/i },
  { name: 'AWS access key AKIA', pattern: /AKIA[0-9A-Z]{12,}/i },
  { name: 'Slack token xoxb-', pattern: /xoxb-[A-Za-z0-9-]{10,}/i },
  { name: 'Stripe live key sk_live', pattern: /sk_live_[A-Za-z0-9]{10,}/i },
  {
    name: 'JSON Web Token eyJ',
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/i,
  },
  { name: 'private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/i },
  {
    name: 'secret-like assignment',
    pattern: /(password|passwd|api[_-]?key|secret|token)\b\s*[:=]\s*['"]?([^\s'"]{6,})/i,
  },
];

// Lines with these words are obvious dummy values.
const DUMMY_PATTERN = /(xxxx|changeme|change_me|example|placeholder|dummy|redacted|your[_-]?)/i;

function isTestPath(path) {
  return /^tests\//i.test(path) || /\/tests\//i.test(path);
}

function isDummy(line) {
  return DUMMY_PATTERN.test(line);
}

/**
 * Walk the patch of one file and test added lines only.
 * Returns [{ file, line, name }], where line is the line number in the new file.
 */
function scanPatch(file, findings) {
  if (!file.patch || isTestPath(file.filename)) return;
  let newLine = 0;
  for (const raw of file.patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      const content = raw.slice(1);
      if (!isDummy(content)) {
        for (const { name, pattern } of SECRET_PATTERNS) {
          if (pattern.test(content)) {
            findings.push({ file: file.filename, line: newLine, name });
            break;
          }
        }
      }
      newLine += 1;
      continue;
    }
    if (raw.startsWith('-') && !raw.startsWith('---')) continue; // removed line: no new line number
    newLine += 1; // context line
  }
}

function findSecrets(files) {
  const findings = [];
  for (const file of files) scanPatch(file, findings);
  return findings;
}

function findDeletions(files) {
  const findings = [];
  let additions = 0;
  let deletions = 0;

  for (const file of files) {
    additions += file.additions || 0;
    deletions += file.deletions || 0;
    if (file.status === 'removed') {
      findings.push({ kind: 'delete', text: 'Deleted file: ' + file.filename });
    }
  }

  if (files.length > MAX_FILES) {
    findings.push({
      kind: 'size',
      text: 'PR changes ' + files.length + ' files (limit ' + MAX_FILES + ')',
    });
  }

  const changed = additions + deletions;
  if (changed > 0 && deletions / changed > MAX_REMOVED_RATIO) {
    findings.push({
      kind: 'size',
      text:
        Math.round((deletions / changed) * 100) +
        '% of changed lines removed (' +
        deletions +
        ' of ' +
        changed +
        ')',
    });
  }

  return findings;
}

const FAILING_CONCLUSIONS = ['failure', 'timed_out', 'action_required'];

function findFailingChecks(checkRuns) {
  return checkRuns
    .filter((run) => FAILING_CONCLUSIONS.includes(String(run.conclusion || '').toLowerCase()))
    .map((run) => ({
      kind: 'check',
      text: 'Check ' + run.name + ' ended with ' + run.conclusion,
    }));
}

function buildCommentBody({ verdict, findings, sha }) {
  const lines = [MARKER, '🦅 Eagles-i Review - ' + verdict, ''];
  if (findings.length === 0) {
    lines.push('No findings.');
  } else {
    for (const finding of findings) {
      const where = finding.file
        ? finding.file + (finding.line ? ':' + finding.line : '')
        : null;
      const what = finding.name ? 'Secret pattern `' + finding.name + '`' : finding.text;
      lines.push('- ' + (where ? what + ' in ' + where : what));
    }
  }
  lines.push('', 'Commit: `' + sha + '`');
  return lines.join('\n');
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

async function listPullRequestFiles(octokit, owner, repo, pull_number, log) {
  return withRetry(log, 'list files', () =>
    octokit.paginate(octokit.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number,
      per_page: 100,
    })
  );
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
    // Fork PRs often have no write permission. Log it and keep going.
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
      // The label does not exist yet. Create it (422 here means it already exists).
      try {
        await octokit.rest.issues.createLabel({ owner, repo, name, color: 'ededed' });
      } catch (createError) {
        if (createError.status !== 422) throw createError;
      }
      return await add();
    }
    // Fork PRs may have no write permission. Log and keep going.
    if (error.status === 403) {
      log.warn('Cannot add label ' + name + ' (no write permission, e.g. fork PR)');
      return;
    }
    throw error;
  }
}

/** Add the verdict label and remove the other two. */
async function setVerdictLabel(octokit, owner, repo, issue_number, target, log) {
  await addLabel(octokit, owner, repo, issue_number, target, log);
  for (const other of Object.values(LABELS)) {
    if (other !== target) {
      await removeLabelQuietly(octokit, owner, repo, issue_number, other, log);
    }
  }
}

async function handlePullRequest(context) {
  const log = context.log;
  const payload = context.payload;
  const octokit = context.octokit;
  const owner = payload.repository.owner.login;
  const repo = payload.repository.name;
  const number = payload.pull_request.number;
  const sha = payload.pull_request.head.sha;

  log.info('Eagles-i review for ' + owner + '/' + repo + '#' + number + ' at ' + sha);

  let files = [];
  let checkRuns = [];

  try {
    files = await listPullRequestFiles(octokit, owner, repo, number, log);
  } catch (error) {
    logApiError(log, 'list files', error);
    return;
  }

  try {
    checkRuns = await listCheckRuns(octokit, owner, repo, sha, log);
  } catch (error) {
    logApiError(log, 'list check runs', error);
    // Keep going: the file checks can still give a verdict.
  }

  const secretFindings = findSecrets(files);
  const deletionFindings = findDeletions(files);
  const checkFindings = findFailingChecks(checkRuns);

  let verdict = 'SAFE';
  const findings = [];

  if (secretFindings.length > 0) {
    // A secret always wins, even with deletions or failing checks.
    verdict = 'BLOCK';
    findings.push(...secretFindings);
  } else {
    if (deletionFindings.length > 0 || checkFindings.length > 0) verdict = 'REVIEW';
    findings.push(...deletionFindings, ...checkFindings);
  }

  const body = buildCommentBody({ verdict, findings, sha });
  const label = LABELS[verdict];

  try {
    await upsertComment(octokit, owner, repo, number, body, log);
  } catch (error) {
    logApiError(log, 'comment', error);
  }

  try {
    await setVerdictLabel(octokit, owner, repo, number, label, log);
  } catch (error) {
    logApiError(log, 'label', error);
  }

  log.info('Eagles-i verdict for #' + number + ': ' + verdict);
}

module.exports = (app) => {
  app.on(['pull_request.opened', 'pull_request.synchronize'], handlePullRequest);
};

// Exposed for the tests.
module.exports.handlePullRequest = handlePullRequest;
module.exports.findSecrets = findSecrets;
module.exports.findDeletions = findDeletions;
module.exports.findFailingChecks = findFailingChecks;
module.exports.buildCommentBody = buildCommentBody;
module.exports.MARKER = MARKER;
module.exports.LABELS = LABELS;
