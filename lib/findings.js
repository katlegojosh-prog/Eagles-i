'use strict';

/**
 * Shared finding shape and comment rendering for Eagles-i V3.
 *
 * A finding is:
 *   { category, severity, weight, code, file?, line?, title, why, fix }
 * severity is the action level: BLOCK, REVIEW or INFO (INFO never changes the
 * verdict). weight is the scale shown to the reader: high, medium or low.
 * A finding never carries a matched secret value.
 */

const { reasonFor, DEFAULT_WEIGHT } = require('./reasons');
const { LIMITS } = require('./limits');

const LEVEL_ORDER = { BLOCK: 0, REVIEW: 1, INFO: 2 };
const WEIGHT_ORDER = { high: 0, medium: 1, low: 2 };

const CATEGORY_ORDER = ['secrets', 'risky', 'code', 'security', 'hygiene', 'checks', 'ai'];

const CATEGORY_TITLES = {
  secrets: 'Secrets',
  risky: 'Risky changes',
  code: 'Code errors',
  security: 'Security patterns',
  hygiene: 'PR hygiene and tests',
  checks: 'Failing checks',
  ai: 'AI review notes',
};

const CATEGORY_INFO = {
  secrets: 'finds tokens, keys and private keys in added lines',
  risky: 'checks scripts, workflows, env files, deletions and diff size',
  code: 'checks conflict markers, debugger, empty catch, TODOs, secret logs and parse errors',
  security: 'checks eval, shell, SQL, HTML, http, TLS and random tokens',
  hygiene: 'checks the description, diff size and test changes',
  checks: 'reads the check runs of the head commit',
  ai: 'optional Groq pass, off when GROQ_API_KEY is unset',
};

const MAX_LISTED = LIMITS.MAX_FINDINGS;

function makeFinding(category, severity, data = {}) {
  const code = data.code || null;
  const reason = code ? reasonFor(code) : null;

  return {
    category,
    severity,
    code,
    weight: data.weight || (reason && reason.weight) || DEFAULT_WEIGHT[severity] || 'medium',
    file: data.file,
    line: data.line,
    title: data.title,
    why: data.why || (reason && reason.why) || '',
    fix: data.fix || (reason && reason.fix) || '',
  };
}

function verdictFor(findings) {
  if (findings.some((f) => f.severity === 'BLOCK')) return 'BLOCK';
  if (findings.some((f) => f.severity === 'REVIEW')) return 'REVIEW';
  return 'SAFE';
}

function sortFindings(findings) {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => {
      const byLevel = (LEVEL_ORDER[a.finding.severity] ?? 3) - (LEVEL_ORDER[b.finding.severity] ?? 3);
      if (byLevel !== 0) return byLevel;
      const byWeight = (WEIGHT_ORDER[a.finding.weight] ?? 3) - (WEIGHT_ORDER[b.finding.weight] ?? 3);
      if (byWeight !== 0) return byWeight;
      return a.index - b.index;
    })
    .map((entry) => entry.finding);
}

function dedupe(findings) {
  const seen = new Set();
  const out = [];
  for (const finding of findings) {
    const key = [
      finding.category,
      finding.severity,
      finding.code || '',
      finding.file || '',
      finding.line || '',
      finding.title,
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
  }
  return out;
}

function countByCategory(findings) {
  const counts = {};
  for (const category of CATEGORY_ORDER) counts[category] = 0;
  for (const finding of findings) {
    counts[finding.category] = (counts[finding.category] || 0) + 1;
  }
  return counts;
}

function countByWeight(findings) {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) {
    if (counts[finding.weight] === undefined) counts[finding.weight] = 0;
    counts[finding.weight] += 1;
  }
  return counts;
}

function countByLevel(findings) {
  const counts = { BLOCK: 0, REVIEW: 0, INFO: 0 };
  for (const finding of findings) {
    if (counts[finding.severity] === undefined) counts[finding.severity] = 0;
    counts[finding.severity] += 1;
  }
  return counts;
}

function where(finding) {
  if (!finding.file) return null;
  return finding.file + (finding.line ? ':' + finding.line : '');
}

function findingLine(finding) {
  const place = where(finding);
  const weight = String(finding.weight || 'medium').toUpperCase();
  const code = finding.code ? ' [' + finding.code + ']' : '';
  const head = weight + code + ' ' + finding.title;
  return place ? '- ' + place + ' ' + head : '- ' + head;
}

function reasonLines(finding) {
  const lines = [];
  if (finding.why) lines.push('  why: ' + finding.why);
  if (finding.fix) lines.push('  fix: ' + finding.fix);
  return lines;
}

function summaryLine(findings) {
  const level = countByLevel(findings);
  const weight = countByWeight(findings);
  return (
    'Summary: ' +
    level.BLOCK + ' block · ' +
    level.REVIEW + ' review · ' +
    level.INFO + ' note · ' +
    'high ' + weight.high + ' · medium ' + weight.medium + ' · low ' + weight.low
  );
}

function partialReasons(partial, coverage) {
  const list = Array.isArray(partial) ? partial : [];
  if (list.length > 0) return list.filter(Boolean);
  if (coverage && Array.isArray(coverage.partial)) return coverage.partial.filter(Boolean);
  return [];
}

/**
 * The AI state is always stated in the comment:
 *  - on: no header suffix, the coverage line says "AI pass on";
 *  - off: "Rules only, AI off";
 *  - incomplete: "AI pass incomplete".
 */
function headerLine(verdict, reasons, aiState) {
  const parts = [];
  if (reasons.length > 0) parts.push('partial: ' + reasons.join(', '));
  if (aiState === 'incomplete') parts.push('AI pass incomplete');
  else if (aiState === 'off') parts.push('Rules only, AI off');
  const suffix = parts.length > 0 ? ' (' + parts.join(' · ') + ')' : '';
  return '🦅 Eagles-i Review - ' + verdict + suffix;
}

function aiLine(coverage) {
  const state = coverage.aiState || (coverage.ai ? 'on' : 'off');
  if (state === 'on') return 'AI pass on';
  if (state === 'incomplete') {
    return 'AI pass incomplete' + (coverage.aiReason ? ' (' + coverage.aiReason + ')' : '');
  }
  if (coverage.aiReason && coverage.aiReason !== 'not configured') {
    return 'AI off (' + coverage.aiReason + ', rules only)';
  }
  return 'AI not configured (rules only)';
}

/**
 * "Coverage: 2/3 files reviewed (67%) · skipped: 0 ignore, 0 generated/lock,
 *  1 binary or no patch, 0 over 1 MB · scan complete · AI pass on"
 */
function coverageLine(coverage) {
  if (!coverage) return null;

  const reviewed = coverage.files || 0;
  const total = coverage.total === undefined ? reviewed : coverage.total || 0;
  const percent = total === 0 ? 0 : Math.round((reviewed / total) * 100);

  const reasons = partialReasons(coverage.partial, null);
  const state = reasons.length > 0 ? 'partial: ' + reasons.join(', ') : 'scan complete';
  const ai = aiLine(coverage);

  return (
    'Coverage: ' +
    reviewed + '/' + total + ' files reviewed (' + percent + '%) · ' +
    'skipped: ' +
    (coverage.ignored || 0) + ' ignore, ' +
    (coverage.generated || 0) + ' generated/lock, ' +
    (coverage.binary || 0) + ' binary or no patch, ' +
    (coverage.large || 0) + ' over 1 MB · ' +
    state + ' · ' +
    ai
  );
}

/**
 * One comment body. Marker first so the next run finds this comment.
 * A BLOCK lists the BLOCK findings first; lower findings wait until it is fixed.
 */
function renderComment({
  verdict,
  findings,
  sha,
  coverage,
  partial,
  aiState,
  marker = '<!-- eagles-i -->',
  limit = MAX_LISTED,
}) {
  const all = dedupe(findings);
  const ordered = sortFindings(all);
  const counts = countByCategory(all);
  const reasons = partialReasons(partial, coverage);
  const state = aiState || (coverage && coverage.aiState);

  const lines = [marker, headerLine(verdict, reasons, state), ''];

  if (ordered.length === 0) {
    lines.push('No findings.');
  } else {
    const blocking = ordered.filter((f) => f.severity === 'BLOCK');
    const listed = blocking.length > 0 ? blocking : ordered;
    const shown = listed.slice(0, limit);
    const hiddenByLimit = listed.length - shown.length;
    const hiddenByBlock = ordered.length - listed.length;

    lines.push(summaryLine(all));

    const byCategory = new Map();
    for (const finding of shown) {
      if (!byCategory.has(finding.category)) byCategory.set(finding.category, []);
      byCategory.get(finding.category).push(finding);
    }

    for (const category of CATEGORY_ORDER) {
      const count = counts[category] || 0;
      lines.push(
        (CATEGORY_TITLES[category] || category) +
          ': ' +
          (CATEGORY_INFO[category] || 'checks this area') +
          ' - ' +
          count +
          (count === 1 ? ' finding' : ' findings')
      );
    }
    lines.push('');

    for (const category of CATEGORY_ORDER) {
      const group = byCategory.get(category);
      if (!group || group.length === 0) continue;
      lines.push('**' + (CATEGORY_TITLES[category] || category) + ' (' + group.length + ')**');
      for (const finding of group) {
        lines.push(findingLine(finding));
        lines.push(...reasonLines(finding));
      }
      lines.push('');
    }

    if (hiddenByLimit > 0) lines.push('+' + hiddenByLimit + ' more (see the log)');
    if (hiddenByBlock > 0) {
      lines.push('+' + hiddenByBlock + ' lower finding(s) after the block is fixed');
    }
  }

  if (reasons.length > 0) {
    lines.push('Scan is partial: ' + reasons.join(', ') + '. Not every file was reviewed.');
  }

  const coverageText = coverageLine(coverage);
  if (coverageText) lines.push(coverageText);

  lines.push('', 'Commit: `' + sha + '`');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

module.exports = {
  CATEGORY_ORDER,
  CATEGORY_TITLES,
  CATEGORY_INFO,
  MAX_LISTED,
  LEVEL_ORDER,
  WEIGHT_ORDER,
  makeFinding,
  verdictFor,
  sortFindings,
  dedupe,
  countByCategory,
  countByWeight,
  countByLevel,
  findingLine,
  summaryLine,
  coverageLine,
  aiLine,
  renderComment,
};
