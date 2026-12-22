'use strict';
// File activity: newest edited file and files changed today, from mtimes. Capped at ~300 ms.
const fs = require('fs');
const path = require('path');
const { iso } = require('./paths');

const SKIP_DIRS = new Set([
  'node_modules', 'vendor', '.git', '.cache', 'dist', 'build',
  '.next', 'target', '.venv', 'venv', '__pycache__', 'coverage', '.svn', '.hg', '.turbo', '.parcel-cache',
]);
const HOUR = 3600e3, DAY = 24 * HOUR;

function level(lastMs, now = Date.now()) {
  if (!lastMs) return 'stale';
  const age = now - lastMs;
  return age < HOUR ? 'active' : age < 3 * DAY ? 'quiet' : 'stale';
}

/** Returns the activity object, or undefined when the budget ran out (caller keeps the old values). */
function scan(root, { budgetMs = Number(process.env.PULSE_SCAN_BUDGET) || 300, maxDepth = 6 } = {}) {
  const start = performance.now();
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const today0 = midnight.getTime();
  let latest = 0, latestRel = null, today = 0, seen = 0;
  const stack = [[root, 0, '']];
  while (stack.length) {
    if (performance.now() - start > budgetMs) return undefined;
    const [dir, depth, rel] = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (depth >= maxDepth || SKIP_DIRS.has(e.name.toLowerCase())) continue;
        if (/(^|\/)wp-content\/uploads$/i.test(r)) continue;
        stack.push([path.join(dir, e.name), depth + 1, r]);
      } else if (e.isFile()) {
        if (!rel && e.name === '.progress.json') continue; // Pulse's own file is not "work"
        if (++seen % 200 === 0 && performance.now() - start > budgetMs) return undefined;
        let m;
        try { m = fs.statSync(path.join(dir, e.name)).mtimeMs; } catch { continue; }
        if (m > latest) { latest = m; latestRel = r; }
        if (m >= today0) today++;
      }
    }
  }
  return { lastEditedFile: latestRel, lastEditedAt: latest ? iso(latest) : null, filesChangedToday: today, level: level(latest) };
}

module.exports = { scan, level, SKIP_DIRS };
