'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox } = require('./helpers');
const { addPulse, stripPulse, isPulse, ALLOW_RULE, diff } = require('../lib/settings');

// shaped like a real file: permissions, the user's own Notification hook, other keys
const SAMPLE = {
  permissions: { allow: ['Bash(npm install *)', 'Bash(ps -W)'] },
  hooks: {
    Notification: [{ hooks: [{ type: 'command', command: 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:/Users/dev/.claude/hooks/notify.ps1"', timeout: 15, async: true }] }],
  },
  statusLine: { type: 'command', command: 'node "C:/Users/dev/.claude/statusline.js"', padding: 0 },
  theme: 'dark',
};
const clone = o => JSON.parse(JSON.stringify(o));

test('install merges: notify.ps1 and every other setting untouched', () => {
  const s = clone(SAMPLE);
  addPulse(s);
  assert.deepEqual(s.hooks.Notification[0], SAMPLE.hooks.Notification[0], 'your notify.ps1 group is first and unchanged');
  assert.equal(s.hooks.Notification.length, 2);
  assert.equal(s.hooks.Notification[1].matcher, 'permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input');
  assert.deepEqual(Object.keys(s.hooks).sort(),
    ['Interrupt', 'Notification', 'PostToolBatch', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure', 'UserPromptSubmit']);
  assert.deepEqual(s.statusLine, SAMPLE.statusLine);
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.permissions.allow, [...SAMPLE.permissions.allow, ALLOW_RULE]);
  const h = s.hooks.Stop[0].hooks[0];
  assert.equal(h.type, 'command');
  assert.match(h.command, /node(\.exe)?$/i);
  assert.ok(isPulse(h));
  assert.equal(h.async, undefined, 'Stop is synchronous');
  assert.equal(s.hooks.UserPromptSubmit[0].hooks[0].async, true, 'UserPromptSubmit never makes Claude wait');
});

test('install twice = same result (idempotent)', () => {
  const once = clone(SAMPLE); addPulse(once);
  const twice = clone(once); addPulse(twice);
  assert.deepEqual(twice, once);
});

test('uninstall gives back exactly what was there', () => {
  const s = clone(SAMPLE);
  addPulse(s);
  stripPulse(s);
  assert.deepEqual(s, SAMPLE);
});

test('a group shared with someone else\'s hook keeps their hook', () => {
  const s = clone(SAMPLE);
  addPulse(s);
  s.hooks.Stop[0].hooks.push({ type: 'command', command: 'echo mine' });
  stripPulse(s);
  assert.deepEqual(s.hooks.Stop, [{ hooks: [{ type: 'command', command: 'echo mine' }] }]);
});

test('diff shows only the real changes', () => {
  const a = ['{', '  "a": 1,', '  "b": 2', '}', ''].join('\n');
  const b = ['{', '  "a": 1,', '  "b": 2,', '  "c": 3', '}', ''].join('\n');
  const d = diff(a, b, 'old', 'new');
  assert.match(d, /^--- old\n\+\+\+ new\n@@ /);
  assert.match(d, /\n- {2}"b": 2\n\+ {2}"b": 2,\n\+ {2}"c": 3\n/);
  assert.equal(diff(a, a, 'x', 'y'), '');
});

test('CLI: dry run writes nothing; --yes backs up then writes; uninstall restores', () => {
  const s = sandbox();
  const file = path.join(s.home, 'settings.json');
  const original = JSON.stringify(SAMPLE, null, 2) + '\n';
  fs.writeFileSync(file, original);
  const env = { PULSE_CLAUDE_SETTINGS: file };

  let r = s.cli(['install-hooks', '--dry-run'], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\+ {4}"PostToolBatch": \[/);
  assert.match(r.stdout, /Dry run: nothing written/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  r = s.cli(['install-hooks'], { env });
  assert.match(r.stdout, /Run again with --yes/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  r = s.cli(['install-hooks', '--yes'], { env });
  assert.equal(r.status, 0, r.stderr);
  const backups = fs.readdirSync(s.home).filter(f => f.startsWith('settings.json.pulse-backup-'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(s.home, backups[0]), 'utf8'), original);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop);

  r = s.cli(['install-hooks', '--yes'], { env });
  assert.match(r.stdout, /nothing to change/);

  r = s.cli(['uninstall-hooks', '--yes'], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'byte-for-byte the original');
});

test('CLI: a broken settings.json is never touched', () => {
  const s = sandbox();
  const file = path.join(s.home, 'settings.json');
  fs.writeFileSync(file, '{ "broken": ');
  const r = s.cli(['install-hooks', '--yes'], { env: { PULSE_CLAUDE_SETTINGS: file } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON, nothing changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "broken": ');
});

test('uninstall leaves nothing behind when the user had no hooks or permissions', () => {
  const s = { theme: 'dark' };
  addPulse(s);
  stripPulse(s);
  assert.deepEqual(s, { theme: 'dark' });
});
