'use strict';
// Where Pulse keeps its files, and how project paths are compared.
// Loaded on every hook call, so it only uses built-in modules.
const os = require('os');
const path = require('path');

function files() {
  const home = process.env.PULSE_HOME ? path.resolve(process.env.PULSE_HOME) : path.join(os.homedir(), '.pulse');
  return {
    home,
    registry: path.join(home, 'projects.json'),
    statusDir: path.join(home, 'status'),
    log: path.join(home, 'pulse.log'),
    presets: path.join(home, 'presets.json'),
    sessions: path.join(home, 'sessions.json'),
    config: path.join(home, 'config.json'),
  };
}

/**
 * Normalise a path for comparison only (never for display):
 * lower case, forward slashes, no trailing slash, Git Bash `/d/x` -> `d:/x`, no `\\?\` prefix.
 */
function norm(p) {
  if (!p) return '';
  let s = String(p).trim().replace(/^\\\\\?\\/, '').replace(/\\/g, '/');
  const drive = /^\/([a-zA-Z])(\/|$)/.exec(s);
  if (drive) s = drive[1] + ':/' + s.slice(3);
  const unc = s.startsWith('//');
  s = s.replace(/\/+/g, '/');
  if (unc) s = '/' + s;
  if (s.length > 1 && s.endsWith('/') && !/^[a-zA-Z]:\/$/.test(s)) s = s.replace(/\/+$/, '');
  return s.toLowerCase();
}

/** The tracked project that contains `cwd` (the deepest one if projects are nested), or null. */
function findProject(projects, cwd) {
  const c = norm(cwd);
  if (!c) return null;
  let best = null, bestLen = -1;
  for (const p of projects || []) {
    const pp = norm(p && p.path);
    if (!pp) continue;
    const inside = c === pp || c.startsWith(pp.endsWith('/') ? pp : pp + '/');
    if (inside && pp.length > bestLen) { best = p; bestLen = pp.length; }
  }
  return best;
}

const iso = ms => new Date(ms).toISOString();

module.exports = { files, norm, findProject, iso };
