'use strict';

/**
 * Run the AI pass within the budget, with one retry.
 *
 * States the comment can show:
 *  - on: the pass ran and returned JSON;
 *  - off: rules only (no key, or the owner cap is used up for today);
 *  - incomplete: a cap, the repo gap or two failed calls stopped the pass.
 *
 * One review makes at most AI_MAX_ATTEMPTS Groq calls. Each call is taken
 * from the budget, so the retry counts too.
 */

const { LIMITS } = require('./limits');
const { callAiPass } = require('./ai');
const { createAiPolicy } = require('./ai-budget');

function realSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const defaultPolicy = createAiPolicy();

async function runAiReview({
  apiKey,
  files,
  existing = [],
  log,
  installationId,
  repoKey,
  policy = defaultPolicy,
  fetchImpl,
  sleep = realSleep,
  timeoutMs,
} = {}) {
  if (!apiKey) return { state: 'off', reason: 'not configured', findings: [] };

  const limits = policy.limits || LIMITS;
  const start = policy.start(installationId);
  if (start === 'off') return { state: 'off', reason: 'daily owner cap', findings: [] };
  if (start === 'incomplete') {
    return { state: 'incomplete', reason: 'daily installation cap', findings: [] };
  }

  if (!(await policy.reserveRepo(repoKey, sleep))) {
    if (log) log.warn('AI pass skipped: repo gap wait is longer than the limit');
    return { state: 'incomplete', reason: 'repo gap', findings: [] };
  }

  let reason = '';
  for (let attempt = 0; attempt < limits.AI_MAX_ATTEMPTS; attempt += 1) {
    if (!policy.takeCall(installationId)) {
      const state = policy.isOff() ? 'off' : 'incomplete';
      return { state, reason: state === 'off' ? 'daily owner cap' : 'daily installation cap', findings: [] };
    }

    const result = await callAiPass({ apiKey, files, existing, log, fetchImpl, timeoutMs });
    if (result.ok) return { state: 'on', reason: '', findings: result.findings };

    reason = result.reason;
    if (attempt + 1 < limits.AI_MAX_ATTEMPTS && log) {
      log.warn('AI pass retrying once after: ' + reason);
    }
  }

  if (log) log.warn('AI pass incomplete: ' + reason);
  return { state: 'incomplete', reason, findings: [] };
}

module.exports = { runAiReview, defaultPolicy, realSleep };
