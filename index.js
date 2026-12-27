'use strict';

const express = require('express');
const { createProbot, createNodeMiddleware } = require('probot');
const appFn = require('./app');

const WEBHOOKS_PATH = '/api/github/webhooks';
const PORT = process.env.PORT || 3000;

// Railway gives the values as variables. Read them here, never in the repo.
const privateKey = process.env.PRIVATE_KEY
  ? process.env.PRIVATE_KEY.replace(/\\n/g, '\n')
  : undefined;

const probot = createProbot({
  overrides: {
    appId: process.env.APP_ID,
    secret: process.env.WEBHOOK_SECRET,
    privateKey,
  },
});

const server = express();

// Health route for Railway.
server.get('/health', (_req, res) => {
  res.status(200).send('ok');
});

// Probot's own middleware handles the webhook body, signature and routes.
server.use(createNodeMiddleware(appFn, { probot, webhooksPath: WEBHOOKS_PATH }));

server.listen(PORT, () => {
  probot.log.info('Eagles-i listening on port ' + PORT + ' (webhooks: ' + WEBHOOKS_PATH + ')');
});
