'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findSecrets, isSecretContainer, looksLikeSecret, lineHasSecret } = require('../lib/secrets');
const { renderComment } = require('../lib/findings');

function patchOf(lines) {
  return '@@ -0,0 +1,' + lines.length + ' @@\n' + lines.map((line) => '+' + line).join('\n');
}

function scan(name, lines) {
  return findSecrets([{ filename: name, status: 'modified', patch: patchOf(lines) }]);
}

test('new secret patterns are found: Groq, OpenAI, Anthropic, Google, Supabase, Slack, AWS, GitHub, Stripe, SendGrid, Telegram', () => {
  const lines = [
    'a = "gsk_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"',
    'b = "sk-proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2"',
    'c = "sk-ant-api03-' + 'A1b2C3d4E5f6"',
    'd = "AIza' + 'SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5"',
    'e = "sb_secret_' + 'A1b2C3d4E5f6G7h8"',
    'f = {"role":"service_role"}',
    'g = "xoxp-' + '1234567890-abcdefghijkl"',
    'h = "ASIA' + 'Z7Q3XK9M2P4R8T6VW5Y7B3N"',
    'i = "ghs_' + 'A1b2C3d4E5f6G7h8I9j0"',
    'j = "rk_live_' + '51AbCdEfGhIjKlMnOpQr"',
    'k = "SG.' + 'A1b2C3d4E5f6G7h8.' + 'I9j0K1l2M3n4O5p6Q7r8S9t0U1v2"',
    'l = "123456789:AA' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r"',
    'm = "-----BEGIN OPENSSH PRIVATE KEY-----"',
    'n = "-----BEGIN PGP PRIVATE KEY BLOCK-----"',
  ];
  const findings = scan('src/config.js', lines);
  assert.equal(findings.length, lines.length);
  for (const finding of findings) {
    assert.equal(finding.severity, 'BLOCK');
    assert.equal(finding.category, 'secrets');
  }
  const names = findings.map((f) => f.title).join('\n');
  assert.ok(names.includes('Groq'));
  assert.ok(names.includes('OpenAI'));
  assert.ok(names.includes('Anthropic'));
  assert.ok(names.includes('Google'));
  assert.ok(names.includes('Supabase secret'));
  assert.ok(names.includes('service_role'));
  assert.ok(names.includes('xoxp-'));
  assert.ok(names.includes('ASIA'));
  assert.ok(names.includes('gho_/ghs_'));
  assert.ok(names.includes('rk_live'));
  assert.ok(names.includes('SendGrid'));
  assert.ok(names.includes('Telegram'));
  assert.ok(names.includes('private key block'));
  assert.ok(names.includes('PGP'));
});

test('the matched secret value never reaches the finding or the comment', () => {
  const value = 'ghp_' + 'Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0Pp9Oo8';
  const findings = scan('src/leak.js', ['const token = "' + value + '";']);
  assert.equal(findings.length, 1);
  assert.ok(!JSON.stringify(findings).includes(value), 'finding holds no secret value');
  const comment = renderComment({ verdict: 'BLOCK', findings, sha: 'abc' });
  assert.ok(!comment.includes(value), 'comment holds no secret value');
  assert.ok(comment.includes('Secret pattern'));
  assert.ok(comment.includes('src/leak.js:1'));
});

test('secret containers get the high-entropy scan, templates and dummy values do not', () => {
  const strong = 'Zx9Qw3Er7Ty1Ui5Op2As8Df4';
  const findings = scan('config/.env.production', ['SIGNING_BLOB=' + strong]);
  assert.equal(findings.length, 1);
  assert.ok(findings[0].title.includes('high-entropy'));

  assert.equal(scan('config/.env.example', ['SIGNING_BLOB=' + strong]).length, 0);
  assert.equal(scan('src/config.js', ['const value = "' + strong + '";']).length, 0);
  assert.equal(scan('config/.env', ['SIGNING_BLOB=changeme' + strong]).length, 0);

  assert.equal(isSecretContainer('deploy/id_rsa'), true);
  assert.equal(isSecretContainer('certs/server.pem'), true);
  assert.equal(isSecretContainer('src/app.js'), false);
  assert.equal(looksLikeSecret('short'), false);
  assert.equal(looksLikeSecret(strong), true);
});

test('test paths are not scanned, and lineHasSecret drives the AI filter', () => {
  assert.equal(scan('tests/fixtures/key.js', ['ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6']).length, 0);
  assert.equal(lineHasSecret('token = "ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"'), true);
  assert.equal(lineHasSecret('const total = items.length;'), false);
  assert.equal(lineHasSecret('api_key = "changeme123456"'), false);
});
