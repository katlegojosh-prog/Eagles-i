'use strict';

/**
 * AI budget for the owner key.
 *
 * Two caps and one gap, all from lib/limits.js:
 *  - calls per installation per UTC day;
 *  - calls for the owner key per UTC day, across every installation;
 *  - a minimum wait between AI runs on one repository.
 *
 * The state lives in memory. A new UTC day resets every counter.
 * A gap wait uses `await sleep`, so the Node worker serves other reviews
 * while one repository waits.
 */

const { LIMITS } = require('./limits');

function dayOf(time) {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * The four answers a review can get:
 *  - run: the AI pass may start;
 *  - off: rules only (no key, or the owner cap is used up for today);
 *  - incomplete: a cap or the repo gap stopped the AI pass.
 */
function createAiPolicy({ limits = LIMITS, now = Date.now } = {}) {
  const state = {
    day: dayOf(now()),
    ownerCalls: 0,
    installs: new Map(),
    repoNext: new Map(),
    globalOff: false,
  };

  function roll() {
    const day = dayOf(now());
    if (day === state.day) return;
    state.day = day;
    state.ownerCalls = 0;
    state.installs.clear();
    state.repoNext.clear();
    state.globalOff = false;
  }

  function installCalls(installationId) {
    return state.installs.get(String(installationId)) || 0;
  }

  /** Rules-only means no AI pass at all, not a broken AI pass. */
  function isOff() {
    roll();
    return state.globalOff;
  }

  /** Decide the state before anything is spent. */
  function start(installationId) {
    roll();
    if (state.globalOff || state.ownerCalls >= limits.AI_CALLS_PER_OWNER_DAY) {
      state.globalOff = true;
      return 'off';
    }
    if (installCalls(installationId) >= limits.AI_CALLS_PER_INSTALL_DAY) return 'incomplete';
    return 'run';
  }

  /** Reserve one Groq call. False means the cap is reached right now. */
  function takeCall(installationId) {
    roll();
    if (state.globalOff || state.ownerCalls >= limits.AI_CALLS_PER_OWNER_DAY) {
      state.globalOff = true;
      return false;
    }
    if (installCalls(installationId) >= limits.AI_CALLS_PER_INSTALL_DAY) return false;
    state.ownerCalls += 1;
    state.installs.set(String(installationId), installCalls(installationId) + 1);
    return true;
  }

  /**
   * Claim the next AI slot for one repository. Waits at most
   * AI_GAP_MAX_WAIT_MS from now; after that the caller skips the AI pass.
   * The wait is a promise, so other repositories keep being served.
   */
  async function reserveRepo(repoKey, sleep) {
    const deadline = now() + limits.AI_GAP_MAX_WAIT_MS;
    for (;;) {
      const at = now();
      const next = state.repoNext.get(repoKey) || 0;
      if (at >= next) {
        state.repoNext.set(repoKey, at + limits.AI_GAP_MS);
        return true;
      }
      if (next > deadline) return false;
      await sleep(next - at);
    }
  }

  return { limits, state, roll, start, takeCall, reserveRepo, isOff };
}

module.exports = { createAiPolicy, dayOf };
