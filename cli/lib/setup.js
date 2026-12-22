'use strict';
// Connects Pulse to Claude Code and takes it out again. The widget runs this from the files
// packed inside the app (or from a source checkout), so <root> holds cli/, commands/ and skills/.
//   setup --state              JSON: is it connected, and what would change
//   setup --connect            copy the files, then add the hooks (settings.json is backed up first)
//   setup --sync               connected already: bring the installed files up to this version
//   setup --remove [--purge]   undo it; tracked projects are kept unless --purge
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { files } = require('./paths');
const { readJsonSafe, writeJsonAtomic } = require('./fsutil');
const settings = require('./settings');

const ROOT = path.join(__dirname, '..', '..');
const COMMANDS = ['track', 'goal', 'progress', 'untrack'];
const hash = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; } };
const receipt = () => path.join(files().home, 'installed.json'); // hashes of the commands and skill Pulse wrote

/** [bundled file, installed file] pairs */
function cliFiles() {
  const lib = path.join(ROOT, 'cli', 'lib');
  return [[path.join(ROOT, 'cli', 'pulse.js'), path.join(files().home, 'pulse.js')],
    ...fs.readdirSync(lib).filter(f => f.endsWith('.js')).map(f => [path.join(lib, f), path.join(files().home, 'lib', f)])];
}
function claudeFiles() {
  const dir = path.dirname(settings.settingsPath());
  return [...COMMANDS.map(n => [path.join(ROOT, 'commands', n + '.md'), path.join(dir, 'commands', n + '.md')]),
    [path.join(ROOT, 'skills', 'pulse', 'SKILL.md'), path.join(dir, 'skills', 'pulse', 'SKILL.md')]];
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyAll({ onlyExisting = false } = {}) {
  for (const [from, to] of cliFiles()) if (hash(from) !== hash(to)) copy(from, to);
  const r = readJsonSafe(receipt());
  const ours = r.ok && r.data && typeof r.data === 'object' ? r.data : {};
  for (const [from, to] of claudeFiles()) {
    const want = hash(from), have = hash(to);
    if (!have && onlyExisting) continue; // you deleted it: leave it deleted
    if (have && have !== want) {
      if (onlyExisting && have !== ours[to]) continue; // you edited it: leave it alone
      if (have !== ours[to]) fs.copyFileSync(to, `${to}.bak-pulse-${settings.stamp()}`);
    }
    if (have !== want) copy(from, to);
    ours[to] = want;
  }
  writeJsonAtomic(receipt(), ours);
}

function state() {
  const out = { node: process.versions.node, claude: fs.existsSync(path.dirname(settings.settingsPath())), connected: false, changes: '', error: null };
  try {
    const p = settings.preview('install-hooks');
    out.connected = p.hasPulse && fs.existsSync(path.join(files().home, 'pulse.js'));
    out.changes = p.diff;
  } catch (e) { out.error = e.message; }
  return out;
}

function connect() {
  settings.preview('install-hooks'); // an unreadable settings.json stops here, before anything is written
  copyAll();
  return settings.apply('install-hooks');
}

function remove(purge) {
  const res = settings.apply('uninstall-hooks');
  const r = readJsonSafe(receipt());
  const ours = r.ok && r.data ? r.data : {};
  for (const [from, to] of claudeFiles()) {
    const have = hash(to);
    if (!have || (have !== ours[to] && have !== hash(from))) continue; // gone, or edited by you
    fs.unlinkSync(to);
    const dir = path.dirname(to), base = path.basename(to) + '.bak-pulse-';
    const backup = fs.readdirSync(dir).filter(f => f.startsWith(base)).sort()[0];
    if (backup) fs.renameSync(path.join(dir, backup), to); // your own file with the same name
    else if (path.basename(to) === 'SKILL.md' && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  }
  const { home } = files();
  if (purge) fs.rmSync(home, { recursive: true, force: true });
  else for (const f of ['pulse.js', 'lib', 'installed.json']) fs.rmSync(path.join(home, f), { recursive: true, force: true });
  return res;
}

function main({ flags }) {
  let out;
  if (flags.connect) out = { ...connect(), ...state() };
  else if (flags.sync) { if (state().connected) copyAll({ onlyExisting: true }); out = state(); }
  else if (flags.remove) out = remove(!!flags.purge);
  else out = state();
  process.stdout.write(JSON.stringify(out) + '\n');
  return 0;
}

module.exports = { main };
