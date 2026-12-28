'use strict';

const { makeFinding } = require('./findings');
const { isLockfile, isMinified } = require('./paths');
const { lineHasSecret } = require('./secrets');

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'openai/gpt-oss-120b';
const MAX_DIFF_CHARS = 24000;
const TIMEOUT_MS = 30000;
const MAX_FINDINGS = 20;

const SEVERITIES = new Set(['high', 'medium', 'low']);

const SYSTEM_PROMPT = [
  'You review a pull request diff.',
  'Reply with JSON only, no markdown.',
  'Shape: {"findings":[{"file":"path","line":1,"severity":"high|medium|low","title":"short","why":"reason","fix":"action"}]}',
  'Only report real problems with a clear reason.',
  'Never repeat secret values.',
].join(' ');

/** Build the diff text: no lockfiles, no minified files, no secret lines, capped. */
function buildDiffText(files) {
  const parts = [];
  let used = 0;
  let truncated = false;

  for (const file of files || []) {
    const name = String(file.filename || '');
    if (isLockfile(name) || isMinified(name)) continue;
    if (!file.patch) continue;

    const kept = file.patch
      .split('\n')
      .filter((line) => !lineHasSecret(line))
      .join('\n');

    const block = '--- ' + name + '\n' + kept;
    if (used + block.length + 1 > MAX_DIFF_CHARS) {
      const room = MAX_DIFF_CHARS - used - 1;
      if (room > 200) parts.push(block.slice(0, room));
      truncated = true;
      break;
    }
    parts.push(block);
    used += block.length + 1;
  }

  const text = parts.join('\n');
  return { text: text.slice(0, MAX_DIFF_CHARS), truncated };
}

function samePlace(a, b) {
  if (!a.file || !b.file) return false;
  if (String(a.file) !== String(b.file)) return false;
  if (!a.line || !b.line) return false;
  return Math.abs(Number(a.line) - Number(b.line)) <= 2;
}

function dedupeAgainst(findings, existing) {
  return findings.filter((finding) => !existing.some((other) => samePlace(finding, other)));
}

function parseModelJson(text) {
  const trimmed = String(text || '').trim();
  if (trimmed === '') return null;
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch (error) {
    return null;
  }
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.findings)) return data.findings;
  return null;
}

function toFindings(items) {
  const out = [];
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue;
    const severity = String(item.severity || '').toLowerCase();
    if (!SEVERITIES.has(severity)) continue;
    const title = String(item.title || '').trim();
    if (title === '') continue;
    const line = Number(item.line);
    const file = typeof item.file === 'string' ? item.file : undefined;
    const why = typeof item.why === 'string' ? item.why.trim() : '';
    const fix = typeof item.fix === 'string' ? item.fix.trim() : '';
    const detail = [why, fix ? 'Fix: ' + fix : ''].filter(Boolean).join(' ');

    out.push(
      makeFinding('ai', severity === 'high' ? 'REVIEW' : 'INFO', {
        file,
        line: Number.isFinite(line) && line > 0 ? line : undefined,
        code: 'AI-NOTE',
        weight: severity,
        title,
        why: why || (detail ? detail : undefined),
        fix: fix || undefined,
      })
    );
  }
  return out;
}

/**
 * One Groq call. Returns { ok, findings, reason } so the caller can retry.
 * Rules: no new dependency, global fetch, 30 s timeout.
 */
async function callAiPass({ apiKey, files, existing = [], log, fetchImpl, timeoutMs = TIMEOUT_MS } = {}) {
  if (!apiKey) return { ok: true, findings: [], reason: 'not configured' };
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ok: true, findings: [], reason: 'no fetch' };

  const { text, truncated } = buildDiffText(files);
  if (text.trim() === '') return { ok: true, findings: [], reason: 'empty diff' };

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await doFetch(GROQ_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              'Review this diff' +
              (truncated ? ' (cut at ' + MAX_DIFF_CHARS + ' characters)' : '') +
              ':\n\n' +
              text,
          },
        ],
      }),
      signal: controller ? controller.signal : undefined,
    });

    if (!response || !response.ok) {
      const status = response ? response.status : 'no response';
      if (log) log.warn('AI pass skipped: Groq returned ' + status);
      return { ok: false, findings: [], reason: 'Groq returned ' + status };
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (log) log.warn('AI pass skipped: response was not JSON');
      return { ok: false, findings: [], reason: 'bad JSON response' };
    }
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? payload.choices[0].message.content
      : '';
    const items = parseModelJson(content);
    if (!items) {
      if (log) log.warn('AI pass skipped: response was not the expected JSON');
      return { ok: false, findings: [], reason: 'bad JSON' };
    }

    const clean = dedupeAgainst(toFindings(items), existing).slice(0, MAX_FINDINGS);
    return { ok: true, findings: clean, reason: '' };
  } catch (error) {
    const reason = error && error.name === 'AbortError' ? 'timeout' : (error && error.message) || 'call failed';
    if (log) log.warn('AI pass skipped: ' + reason);
    return { ok: false, findings: [], reason };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Kept for the V2 callers and tests: findings only, an error means none. */
async function runAiPass(options = {}) {
  const result = await callAiPass(options);
  return result.ok ? result.findings : [];
}

module.exports = {
  runAiPass,
  callAiPass,
  buildDiffText,
  parseModelJson,
  toFindings,
  dedupeAgainst,
  GROQ_URL,
  MODEL,
  MAX_DIFF_CHARS,
};
