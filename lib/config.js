'use strict';

/**
 * .eagles-i.yml from the DEFAULT branch only.
 * Two keys are supported: ignore (list of globs) and max_files (number).
 * No YAML dependency.
 */

function unquote(value) {
  let out = String(value || '').trim();
  if (
    (out.startsWith('"') && out.endsWith('"')) ||
    (out.startsWith("'") && out.endsWith("'"))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

const DEFAULT_CONFIG = { ignore: [], max_files: null };

function parseInlineList(value) {
  const inner = value.slice(1, value.lastIndexOf(']'));
  return inner
    .split(',')
    .map((item) => unquote(item))
    .filter((item) => item !== '');
}

function parseConfig(text) {
  const config = { ignore: [], max_files: null };
  if (typeof text !== 'string' || text.trim() === '') return config;

  let inIgnore = false;
  for (const raw of text.split(/\r?\n/)) {
    const withoutComment = raw.replace(/(^|\s)#.*$/, '');
    if (withoutComment.trim() === '') continue;

    const item = /^\s*-\s*(.+)$/.exec(withoutComment);
    if (item && inIgnore) {
      config.ignore.push(unquote(item[1]));
      continue;
    }

    const pair = /^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(withoutComment);
    if (!pair) {
      inIgnore = false;
      continue;
    }

    const key = pair[1].toLowerCase();
    const value = pair[2].trim();

    if (key === 'ignore') {
      if (value.startsWith('[')) {
        config.ignore.push(...parseInlineList(value));
        inIgnore = false;
      } else if (value === '') {
        inIgnore = true;
      } else {
        config.ignore.push(unquote(value));
        inIgnore = false;
      }
      continue;
    }

    if (key === 'max_files') {
      const number = Number(unquote(value));
      if (Number.isFinite(number) && number > 0) config.max_files = Math.floor(number);
      inIgnore = false;
      continue;
    }

    inIgnore = false;
  }

  return config;
}

function escapeRegex(text) {
  return text.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

function globToRegExp(glob) {
  let out = '';
  const source = String(glob || '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '*') {
      if (source[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
      continue;
    }
    if (char === '?') {
      out += '[^/]';
      continue;
    }
    out += escapeRegex(char);
  }
  return new RegExp('^' + out + '$');
}

function isIgnored(path, globs) {
  if (!Array.isArray(globs) || globs.length === 0) return false;
  const name = String(path || '');
  for (const glob of globs) {
    const pattern = String(glob || '').trim();
    if (pattern === '') continue;
    if (globToRegExp(pattern).test(name)) return true;
    // A bare folder name also covers everything under it.
    if (!pattern.includes('*') && name.startsWith(pattern.replace(/\/+$/, '') + '/')) return true;
  }
  return false;
}

/** Read .eagles-i.yml at ref. Any miss or error means defaults. */
async function loadConfig(octokit, owner, repo, ref, log) {
  if (!ref) return { ...DEFAULT_CONFIG };
  try {
    const response = await octokit.rest.repos.getContent({ owner, repo, path: '.eagles-i.yml', ref });
    const data = response && response.data;
    if (!data || Array.isArray(data) || !data.content) return { ...DEFAULT_CONFIG };
    const text = Buffer.from(data.content, 'base64').toString('utf8');
    return parseConfig(text);
  } catch (error) {
    if (error && error.status !== 404 && log) {
      log.debug('Config not read (using defaults): ' + (error.message || 'no config file'));
    }
    return { ...DEFAULT_CONFIG };
  }
}

module.exports = { parseConfig, globToRegExp, isIgnored, loadConfig, DEFAULT_CONFIG };
