'use strict';

/**
 * A small queue for reviews.
 *
 * - One worker: jobs run one at a time, in the order they were first queued.
 * - One running job and one queued job per key (a PR).
 * - A newer push for a key replaces the queued job. The replaced job resolves
 *   with { replaced: true }, so its caller never waits forever.
 * - The queue does not decide if a review is stale. The review checks the PR
 *   head before it posts, and skips the post when the head has moved.
 *
 * The state lives in memory, so a restart empties the queue.
 */

function createQueue({ run, onError } = {}) {
  if (typeof run !== 'function') {
    throw new Error('createQueue needs a run function');
  }

  const pending = [];
  const status = new Map(); // key -> 'queued' | 'running'
  let active = null;

  function submit(key, task) {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const job = { key, task, resolve, reject };

    const queuedIndex = pending.findIndex((item) => item.key === key);
    if (queuedIndex >= 0) {
      // A newer push replaces the job that was waiting for this PR.
      const old = pending[queuedIndex];
      pending[queuedIndex] = job;
      old.resolve({ replaced: true });
      return promise;
    }

    pending.push(job);
    if (status.get(key) !== 'running') status.set(key, 'queued');
    drain();
    return promise;
  }

  function drain() {
    if (active) return active;

    active = (async () => {
      while (pending.length > 0) {
        const job = pending.shift();
        status.set(job.key, 'running');
        try {
          job.resolve(await run(job.task));
        } catch (error) {
          if (onError) onError(error, job);
          job.reject(error);
        }
        if (pending.some((item) => item.key === job.key)) {
          status.set(job.key, 'queued');
        } else {
          status.delete(job.key);
        }
      }
      active = null;
    })();

    return active;
  }

  async function idle() {
    while (active) {
      await active.catch(() => {});
    }
  }

  return {
    submit,
    idle,
    statusOf: (key) => status.get(key),
    waiting: () => pending.length,
  };
}

module.exports = { createQueue };
