'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../index');

function envWithout(keys) {
  const env = { ...process.env };
  for (const key of keys) {
    delete env[key];
  }
  return env;
}

test('PRIVATE_KEY missing: /health returns 503 with a reason and the process stays up', async () => {
  const env = envWithout(['PRIVATE_KEY', 'APP_ID', 'WEBHOOK_SECRET']);
  const app = start({ env, port: 0 });
  await app.ready;
  const { port } = app.httpServer.address();

  try {
    const first = await fetch('http://127.0.0.1:' + port + '/health');
    assert.equal(first.status, 503);
    const body = await first.json();
    assert.equal(body.ok, false);
    assert.equal(typeof body.reason, 'string');
    assert.ok(body.reason.length > 0, 'reason tells why startup failed');

    // The listener is still up after the failed start.
    const second = await fetch('http://127.0.0.1:' + port + '/health');
    assert.equal(second.status, 503);
  } finally {
    await app.close();
  }
});
