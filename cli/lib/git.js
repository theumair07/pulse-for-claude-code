'use strict';
// Git is optional: only when the project has a .git, and any failure (no git, odd repo) means null.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function info(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return null;
  // --no-optional-locks: never take .git/index.lock, so Pulse can't block your own git commands
  const run = args => execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    timeout: 1500, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    let branch = '';
    try { branch = run(['symbolic-ref', '--short', '-q', 'HEAD']); } catch { /* detached HEAD */ }
    if (!branch) branch = run(['rev-parse', '--short', 'HEAD']);
    const porcelain = run(['status', '--porcelain']);
    return { branch, uncommitted: porcelain ? porcelain.split('\n').filter(Boolean).length : 0 };
  } catch {
    return null;
  }
}

module.exports = { info };
