'use strict';

const { makeFinding } = require('./findings');
const { isTestPath } = require('./paths');

/** Added lines only, case-insensitive. Names are shown, matched values never are. */
const SECRET_PATTERNS = [
  { name: 'GitHub token ghp_', code: 'SECRET-GHP', pattern: /ghp_[A-Za-z0-9]{10,}/i },
  { name: 'GitHub token github_pat_', code: 'SECRET-PAT', pattern: /github_pat_[A-Za-z0-9_]{10,}/i },
  { name: 'GitHub app token gho_/ghs_', code: 'SECRET-GHO', pattern: /\bgh[os]_[A-Za-z0-9]{10,}/i },
  { name: 'AWS access key AKIA', code: 'SECRET-AKIA', pattern: /AKIA[0-9A-Z]{12,}/i },
  { name: 'AWS temporary key ASIA', code: 'SECRET-ASIA', pattern: /\bASIA[0-9A-Z]{12,}/i },
  { name: 'Slack token xoxb-', code: 'SECRET-XOXB', pattern: /xoxb-[A-Za-z0-9-]{10,}/i },
  { name: 'Slack token xoxp-/xoxa-', code: 'SECRET-XOXP', pattern: /xox[pac]-[A-Za-z0-9-]{10,}/i },
  { name: 'Stripe live key sk_live', code: 'SECRET-SK', pattern: /sk_live_[A-Za-z0-9]{10,}/i },
  { name: 'Stripe restricted key rk_live', code: 'SECRET-RK', pattern: /rk_live_[A-Za-z0-9]{10,}/i },
  { name: 'Groq key gsk_', code: 'SECRET-GROQ', pattern: /\bgsk_[A-Za-z0-9]{20,}/i },
  { name: 'Anthropic key sk-ant-', code: 'SECRET-ANTH', pattern: /\bsk-ant-[A-Za-z0-9_-]{10,}/i },
  { name: 'OpenAI key sk-', code: 'SECRET-OPENAI', pattern: /\bsk-[A-Za-z0-9_-]{20,}/i },
  { name: 'Google API key AIza', code: 'SECRET-GOOG', pattern: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: 'Supabase secret sb_secret_', code: 'SECRET-SB', pattern: /\bsb_secret_[A-Za-z0-9_-]{10,}/i },
  { name: 'Supabase service_role claim', code: 'SECRET-SBROLE', pattern: /["']?role["']?\s*:\s*["']service_role["']/i },
  { name: 'SendGrid key SG.', code: 'SECRET-SG', pattern: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/ },
  { name: 'Telegram bot token', code: 'SECRET-TG', pattern: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/ },
  { name: 'private key block', code: 'SECRET-PK', pattern: /-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/ },
  { name: 'PGP private key block', code: 'SECRET-PGP', pattern: /-----BEGIN PGP PRIVATE KEY BLOCK-----/ },
  {
    name: 'JSON Web Token eyJ',
    code: 'SECRET-JWT',
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/i,
  },
  {
    name: 'secret-like assignment',
    code: 'SECRET-ASSIGN',
    pattern: /(password|passwd|api[_-]?key|secret|token)\b\s*[:=]\s*['"]?([^\s'"]{6,})/i,
  },
];

/** Lines with these words hold obvious dummy values. */
const DUMMY_PATTERN = /(xxxx|changeme|change_me|example|placeholder|dummy|redacted|your[_-]?|sample|testing)/i;

/** Files whose name says "secret container". */
const CONTAINER_PATTERN = /(^|\/)\.env(\.[^/]*)?$|\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)|secret|credential/i;

/** Template files hold placeholders, not real values. */
const TEMPLATE_PATTERN = /\.(example|sample|template|dist|md)$/i;

function isDummy(line) {
  return DUMMY_PATTERN.test(line);
}

function isSecretContainer(path) {
  const name = String(path || '');
  return CONTAINER_PATTERN.test(name) && !TEMPLATE_PATTERN.test(name);
}

const TOKEN_PATTERN = /[A-Za-z0-9_\-+/=]{20,}/g;

/** Long, mixed-class, non-repeating token: a good guess for a real secret. */
function looksLikeSecret(token) {
  if (typeof token !== 'string' || token.length < 20) return false;
  if (/^(.)\1+$/.test(token)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(token)).length;
  if (classes < 3) return false;
  const unique = new Set(token).size;
  return unique / token.length >= 0.4;
}

function firstPattern(line) {
  for (const { name, code, pattern } of SECRET_PATTERNS) {
    if (pattern.test(line)) return { name, code };
  }
  return null;
}

/** True when a diff line matches a secret rule. Used to keep the AI input clean. */
function lineHasSecret(line) {
  if (typeof line !== 'string') return false;
  if (isDummy(line)) return false;
  return firstPattern(line) !== null;
}

function entropyMatch(line) {
  const tokens = line.match(TOKEN_PATTERN) || [];
  for (const token of tokens) {
    if (looksLikeSecret(token)) {
      return { name: 'high-entropy string in a secret file', code: 'SECRET-ENTROPY' };
    }
  }
  return null;
}

function addedLines(file) {
  const out = [];
  if (!file || typeof file.patch !== 'string') return out;
  let newLine = 0;
  for (const raw of file.patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      out.push({ line: newLine, content: raw.slice(1) });
      newLine += 1;
      continue;
    }
    if (raw.startsWith('-') && !raw.startsWith('---')) continue;
    newLine += 1;
  }
  return out;
}

function scanFile(file) {
  const findings = [];
  if (!file || typeof file !== 'object') return findings;
  if (!file.patch || isTestPath(file.filename)) return findings;
  const container = isSecretContainer(file.filename);

  for (const { line, content } of addedLines(file)) {
    if (isDummy(content)) continue;
    const match = firstPattern(content) || (container ? entropyMatch(content) : null);
    if (!match) continue;
    findings.push(
      makeFinding('secrets', 'BLOCK', {
        file: file.filename,
        line,
        code: match.code,
        title: 'Secret pattern `' + match.name + '`',
      })
    );
  }

  return findings;
}

function findSecrets(files) {
  const findings = [];
  for (const file of files || []) findings.push(...scanFile(file));
  return findings;
}

module.exports = {
  SECRET_PATTERNS,
  DUMMY_PATTERN,
  isDummy,
  isSecretContainer,
  looksLikeSecret,
  lineHasSecret,
  addedLines,
  findSecrets,
};
