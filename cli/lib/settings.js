'use strict';
// Add / remove Pulse's hooks (and one allow rule) in ~/.claude/settings.json.
// Merges, never overwrites: other hooks and settings are left exactly as they are.
// Always shows a diff; writes only with --yes, after a timestamped backup.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { files } = require('./paths');
const { writeAtomic } = require('./fsutil');

const ALLOW_RULE = 'Bash(node ~/.pulse/pulse.js *)';
const WAITING_MATCHER = 'permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input';

const settingsPath = () => process.env.PULSE_CLAUDE_SETTINGS || path.join(os.homedir(), '.claude', 'settings.json');
const slash = p => p.replace(/\\/g, '/');

function pulseHandler(extra) {
  return { type: 'command', command: slash(process.execPath), args: [slash(path.join(files().home, 'pulse.js')), 'hook'], ...extra };
}

/** One matcher group per event. Async where Claude must never wait; sync where reliability matters. */
function plan() {
  const async = { async: true, timeout: 10 };
  return {
    SessionStart: [{ hooks: [pulseHandler(async)] }],
    UserPromptSubmit: [{ hooks: [pulseHandler(async)] }],
    Notification: [{ matcher: WAITING_MATCHER, hooks: [pulseHandler(async)] }],
    PostToolBatch: [{ hooks: [pulseHandler(async)] }],
    Stop: [{ hooks: [pulseHandler({ timeout: 5 })] }],
    StopFailure: [{ hooks: [pulseHandler({ timeout: 5 })] }],
    Interrupt: [{ hooks: [pulseHandler({ timeout: 5 })] }],
    SessionEnd: [{ hooks: [pulseHandler({ timeout: 2 })] }],
  };
}

/** A handler is Pulse's when it runs our pulse.js: the install path, any .pulse/pulse.js, or <x>/pulse.js hook. */
function isPulse(h) {
  if (!h || typeof h !== 'object') return false;
  const args = Array.isArray(h.args) ? h.args.filter(x => typeof x === 'string') : [];
  const target = slash(path.join(files().home, 'pulse.js')).toLowerCase();
  return [h.command, ...args].filter(x => typeof x === 'string').map(x => slash(x).toLowerCase()).some(x =>
    x === target || x.includes(target) || /\/\.pulse\/pulse\.js/.test(x) || (x.endsWith('/pulse.js') && args.includes('hook')));
}

/** Remove every Pulse handler; drop groups and events that end up empty. */
function stripPulse(settings) {
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = [];
    for (const g of groups) {
      if (!g || !Array.isArray(g.hooks)) { kept.push(g); continue; }
      const rest = g.hooks.filter(h => !isPulse(h));
      if (rest.length === g.hooks.length) kept.push(g);
      else if (rest.length) kept.push({ ...g, hooks: rest });
    }
    if (kept.length) hooks[event] = kept; else delete hooks[event];
  }
  if (settings.hooks === hooks && !Object.keys(hooks).length) delete settings.hooks;
  const allow = settings.permissions && settings.permissions.allow;
  if (Array.isArray(allow) && allow.includes(ALLOW_RULE)) {
    settings.permissions.allow = allow.filter(r => r !== ALLOW_RULE);
    // nothing else in there: Pulse added the block, so it goes too
    if (!settings.permissions.allow.length) delete settings.permissions.allow;
    if (!Object.keys(settings.permissions).length) delete settings.permissions;
  }
}

function addPulse(settings) {
  stripPulse(settings);
  settings.hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  for (const [event, groups] of Object.entries(plan())) {
    settings.hooks[event] = [...(Array.isArray(settings.hooks[event]) ? settings.hooks[event] : []), ...groups];
  }
  settings.permissions = settings.permissions && typeof settings.permissions === 'object' ? settings.permissions : {};
  const allow = Array.isArray(settings.permissions.allow) ? settings.permissions.allow : [];
  if (!allow.includes(ALLOW_RULE)) allow.push(ALLOW_RULE);
  settings.permissions.allow = allow;
}

/* ---------- unified diff (line based, 3 lines of context) ---------- */

function diff(aText, bText, aName, bName) {
  const a = aText.split('\n'), b = bText.split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf);
  // LCS on the changed middle only
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  for (let k = 0; k < pre; k++) ops.push([' ', a[k]]);
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { ops.push(['-', A[i]]); i++; }
    else { ops.push(['+', B[j]]); j++; }
  }
  for (let k = a.length - suf; k < a.length; k++) ops.push([' ', a[k]]);
  if (!ops.some(o => o[0] !== ' ')) return '';

  const out = [`--- ${aName}`, `+++ ${bName}`];
  const C = 3;
  let k = 0, la = 1, lb = 1;
  while (k < ops.length) {
    if (ops[k][0] === ' ') { k++; la++; lb++; continue; }
    let start = Math.max(0, k - C);
    let end = k;
    for (let gap = 0; end < ops.length; end++) {
      if (ops[end][0] === ' ') { if (++gap > 2 * C) { end -= C; break; } } else gap = 0;
    }
    end = Math.min(end, ops.length);
    const back = k - start;
    const sa = la - back, sb = lb - back;
    const chunk = ops.slice(start, end);
    const ca = chunk.filter(o => o[0] !== '+').length, cb = chunk.filter(o => o[0] !== '-').length;
    out.push(`@@ -${sa},${ca} +${sb},${cb} @@`);
    for (const [op, line] of chunk) out.push(op + line);
    for (let x = k; x < end; x++) { if (ops[x][0] !== '+') la++; if (ops[x][0] !== '-') lb++; }
    k = end;
  }
  return out.join('\n');
}

/* ---------- command ---------- */

function main(cmd, { flags }) {
  const file = settingsPath();
  let raw = '{}\n';
  if (fs.existsSync(file)) raw = fs.readFileSync(file, 'utf8');
  let settings;
  try { settings = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error(`${file} is not valid JSON, nothing changed (${e.message})`); }
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const same = JSON.stringify(settings, null, 2) + '\n';
  const roundTrips = same === raw.replace(/\r\n/g, '\n');

  if (cmd === 'install-hooks') addPulse(settings); else stripPulse(settings);
  const next = (JSON.stringify(settings, null, 2) + '\n').replace(/\n/g, eol);

  const d = diff(raw.replace(/\r\n/g, '\n'), next.replace(/\r\n/g, '\n'), file, file + ' (new)');
  if (!d) { process.stdout.write(`${file}: nothing to change.\n`); return 0; }
  if (!roundTrips) process.stdout.write('Note: this file is not in the standard 2-space JSON layout, so the diff also shows layout changes.\n');
  process.stdout.write(d + '\n');

  if (flags['dry-run'] || !flags.yes) {
    process.stdout.write(flags['dry-run'] ? '\nDry run: nothing written.\n' : '\nNothing written. Run again with --yes to apply.\n');
    return 0;
  }
  if (cmd === 'install-hooks' && !fs.existsSync(path.join(files().home, 'pulse.js'))) {
    process.stdout.write(`\nWarning: ${path.join(files().home, 'pulse.js')} does not exist yet; hooks will do nothing until install.ps1 copies it.\n`);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const backup = `${file}.pulse-backup-${stamp}`;
  if (fs.existsSync(file)) fs.copyFileSync(file, backup);
  writeAtomic(file, next);
  process.stdout.write(`\nBacked up to ${backup}\nWrote ${file}\n`);
  return 0;
}

module.exports = { main, addPulse, stripPulse, plan, diff, isPulse, ALLOW_RULE };
