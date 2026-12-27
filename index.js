'use strict';

const express = require('express');
const appFn = require('./app');

const WEBHOOKS_PATH = '/api/github/webhooks';
const DEFAULT_PORT = 3000;

function log(message) {
  console.log('[eagles-i] ' + message);
}

function yesNo(value) {
  return value ? 'yes' : 'no';
}

// Put the key into one standard shape: PKCS#1 or PKCS#8 PEM with real newlines.
// Accepts a base64-encoded PEM too, and strips quotes and outer spaces.
function normalisePrivateKey(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return undefined;
  }

  let key = raw.trim();

  // Strip wrapping quotes (and any spaces around them).
  let changed = true;
  while (changed && key.length > 0) {
    changed = false;
    const first = key[0];
    const last = key[key.length - 1];
    if (first === '"' || first === "'" || first === '`') {
      key = key.slice(1);
      changed = true;
    }
    if (key.length > 0 && (last === '"' || last === "'" || last === '`')) {
      key = key.slice(0, -1);
      changed = true;
    }
    const trimmed = key.trim();
    if (trimmed !== key) {
      key = trimmed;
      changed = true;
    }
  }

  // Railway gives literal \n sequences; turn them into real newlines.
  key = key.replace(/\\n/g, '\n').trim();

  // If it is not PEM yet, it may be the whole key encoded as base64.
  if (!key.includes('BEGIN')) {
    const compact = key.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=]+$/.test(compact)) {
      const decoded = Buffer.from(compact, 'base64').toString('utf8').trim();
      if (decoded.includes('BEGIN')) {
        key = decoded.replace(/\\n/g, '\n').trim();
      }
    }
  }

  return key === '' ? undefined : key;
}

// Log the shape of PRIVATE_KEY only. Never log the value.
function logPrivateKeyShape(raw) {
  const key = normalisePrivateKey(raw);

  if (key) {
    log('ENV PRIVATE_KEY: present (length ' + key.length + ')');
  } else {
    log('ENV PRIVATE_KEY: MISSING');
  }

  log('PRIVATE_KEY contains BEGIN RSA PRIVATE KEY: ' + yesNo(key && key.includes('BEGIN RSA PRIVATE KEY')));
  log('PRIVATE_KEY contains BEGIN PRIVATE KEY: ' + yesNo(key && key.includes('BEGIN PRIVATE KEY')));
  log('PRIVATE_KEY contains END line: ' + yesNo(key && /-----END [A-Z ]*PRIVATE KEY-----/.test(key)));

  const firstLine = key ? key.split('\n')[0] : '';
  log('PRIVATE_KEY first line: ' + (firstLine === '' ? '(none)' : firstLine));

  return key;
}

function logEnvShape(env) {
  const appId = env.APP_ID;
  if (appId === undefined || appId === '') {
    log('ENV APP_ID: MISSING');
  } else {
    log('ENV APP_ID: present, numeric: ' + yesNo(/^\d+$/.test(String(appId).trim())));
  }

  if (env.WEBHOOK_SECRET === undefined || env.WEBHOOK_SECRET === '') {
    log('ENV WEBHOOK_SECRET: MISSING');
  } else {
    log('ENV WEBHOOK_SECRET: present (length ' + String(env.WEBHOOK_SECRET).length + ')');
  }
}

function start({ env = process.env, port = env.PORT } = {}) {
  const state = { startupError: null };

  const server = express();

  // Health route for Railway. It reports the startup error instead of hiding it.
  server.get('/health', (_req, res) => {
    if (state.startupError) {
      res.status(503).json({ ok: false, reason: state.startupError.message });
      return;
    }
    res.status(200).send('ok');
  });

  // 1. Listen first, so Railway can always reach /health and read the reason.
  const given = port === undefined || port === null || port === '' ? DEFAULT_PORT : Number(port);
  const listenPort = Number.isFinite(given) ? given : DEFAULT_PORT;
  const httpServer = server.listen(listenPort, '0.0.0.0', () => {
    log('Eagles-i listening on port ' + httpServer.address().port + ' (host 0.0.0.0)');
  });
  const ready = new Promise((resolve) => {
    if (httpServer.listening) resolve();
    else httpServer.once('listening', () => resolve());
  });

  // 2. Check the environment, then create Probot. Any error keeps the app up.
  try {
    logEnvShape(env);
    const privateKey = logPrivateKeyShape(env.PRIVATE_KEY);
    if (!privateKey) {
      throw new Error('PRIVATE_KEY is missing or empty');
    }

    // Hand the normalised key to Probot.
    env.PRIVATE_KEY = privateKey;

    const { createProbot, createNodeMiddleware } = require('probot');
    const probot = createProbot({
      overrides: {
        appId: env.APP_ID,
        secret: env.WEBHOOK_SECRET,
        privateKey,
      },
    });

    // 3. Mount the webhook middleware once Probot is ready.
    server.use(createNodeMiddleware(appFn, { probot, webhooksPath: WEBHOOKS_PATH }));
    log('Eagles-i webhooks mounted at ' + WEBHOOKS_PATH);
  } catch (error) {
    state.startupError = error;
    log('EAGLES-I START FAILED: ' + error.message);
  }

  return {
    server,
    httpServer,
    state,
    ready,
    close() {
      return new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

if (require.main === module) {
  start();
}

module.exports = { start, normalisePrivateKey, WEBHOOKS_PATH };
