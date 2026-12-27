'use strict';

/**
 * Shared finding shape and comment rendering for Eagles-i V2.
 *
 * A finding is:
 *   { category, severity, file?, line?, title, detail? }
 * severity is BLOCK, REVIEW or INFO (INFO never changes the verdict).
 * A finding never carries a matched secret value.
 */

const SEVERITY_ORDER = { BLOCK: 0, REVIEW: 1, INFO: 2 };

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

const MAX_LISTED = 50;

function makeFinding(category, severity, data) {
  return {
    category,
    severity,
    file: data.file,
    line: data.line,
    title: data.title,
    detail: data.detail,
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
      const bySeverity = SEVERITY_ORDER[a.finding.severity] - SEVERITY_ORDER[b.finding.severity];
      if (bySeverity !== 0) return bySeverity;
      return a.index - b.index;
    })
    .map((entry) => entry.finding);
}

function dedupe(findings) {
  const seen = new Set();
  const out = [];
  for (const finding of findings) {
    const key = [finding.category, finding.severity, finding.file || '', finding.line || '', finding.title].join('|');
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

function where(finding) {
  if (!finding.file) return null;
  return finding.file + (finding.line ? ':' + finding.line : '');
}

function findingLine(finding) {
  const place = where(finding);
  return place ? '- ' + place + ' - ' + finding.title : '- ' + finding.title;
}

/**
 * One comment body. Markers stay first so the next run finds this comment.
 * BLOCK findings win, so when a BLOCK exists only the BLOCK findings are listed.
 */
function renderComment({ verdict, findings, sha, marker = '<!-- eagles-i -->', limit = MAX_LISTED }) {
  const all = dedupe(findings);
  const ordered = sortFindings(all);
  const counts = countByCategory(all);

  const lines = [marker, '\uD83E\uDD85 Eagles-i Review - ' + verdict, ''];

  if (ordered.length === 0) {
    lines.push('No findings.');
  } else {
    const blocking = ordered.filter((f) => f.severity === 'BLOCK');
    const listed = blocking.length > 0 ? blocking : ordered;
    const shown = listed.slice(0, limit);
    const hiddenByLimit = listed.length - shown.length;
    const hiddenByBlock = ordered.length - listed.length;

    const countText = CATEGORY_ORDER.map((category) => category + ' ' + counts[category]).join(' \u00B7 ');
    lines.push('Findings: ' + countText);
    lines.push('');

    const byCategory = new Map();
    for (const finding of shown) {
      if (!byCategory.has(finding.category)) byCategory.set(finding.category, []);
      byCategory.get(finding.category).push(finding);
    }

    for (const category of CATEGORY_ORDER) {
      const group = byCategory.get(category);
      if (!group || group.length === 0) continue;
      lines.push('**' + (CATEGORY_TITLES[category] || category) + ' (' + group.length + ')**');
      for (const finding of group) lines.push(findingLine(finding));
      lines.push('');
    }

    if (hiddenByLimit > 0) lines.push('+' + hiddenByLimit + ' more');
    if (hiddenByBlock > 0) {
      lines.push('+' + hiddenByBlock + ' lower finding(s) after the block is fixed');
    }
  }

  lines.push('', 'Commit: `' + sha + '`');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

module.exports = {
  CATEGORY_ORDER,
  CATEGORY_TITLES,
  MAX_LISTED,
  SEVERITY_ORDER,
  makeFinding,
  verdictFor,
  sortFindings,
  dedupe,
  countByCategory,
  findingLine,
  renderComment,
};
