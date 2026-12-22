'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox } = require('./helpers');

function setup(initial) {
  const s = sandbox();
  const claude = path.join(s.root, '.claude');
  const file = path.join(claude, 'settings.json');
  fs.mkdirSync(path.join(claude, 'commands'), { recursive: true });
  if (initial != null) fs.writeFileSync(file, initial);
  const run = (...a) => { const r = s.cli(['setup', ...a], { env: { PULSE_CLAUDE_SETTINGS: file } }); return { ...r, json: r.status === 0 ? JSON.parse(r.stdout) : null }; };
  return { ...s, claude, file, run, at: p => path.join(claude, p) };
}
const ORIGINAL = '{\n  "theme": "dark"\n}\n';

test('state only looks; connect installs everything; remove puts it all back', () => {
  const s = setup(ORIGINAL);
  let r = s.run('--state').json;
  assert.equal(r.connected, false);
  assert.match(r.changes, /\+.*PostToolBatch/);
  assert.equal(fs.readFileSync(s.file, 'utf8'), ORIGINAL);
  assert.ok(!fs.existsSync(path.join(s.home, 'pulse.js')));

  r = s.run('--connect').json;
  assert.equal(r.connected, true);
  assert.equal(r.changes, '');
  assert.equal(fs.readFileSync(r.backup, 'utf8'), ORIGINAL);
  for (const f of ['commands/track.md', 'commands/goal.md', 'commands/progress.md', 'commands/untrack.md', 'skills/pulse/SKILL.md']) assert.ok(fs.existsSync(s.at(f)), f);
  for (const f of ['pulse.js', 'lib/hook.js', 'lib/setup.js']) assert.ok(fs.existsSync(path.join(s.home, f)), f);

  fs.writeFileSync(path.join(s.home, 'projects.json'), '{"projects":[]}');
  assert.equal(s.run('--remove').status, 0);
  assert.equal(fs.readFileSync(s.file, 'utf8'), ORIGINAL);
  assert.ok(!fs.existsSync(s.at('commands/track.md')));
  assert.ok(!fs.existsSync(s.at('skills/pulse')));
  assert.ok(!fs.existsSync(path.join(s.home, 'pulse.js')));
  assert.ok(fs.existsSync(path.join(s.home, 'projects.json')), 'tracked projects are kept');
  s.run('--remove', '--purge');
  assert.ok(!fs.existsSync(s.home));
});

test("your own command with the same name is backed up and comes back", () => {
  const s = setup(ORIGINAL);
  fs.writeFileSync(s.at('commands/goal.md'), 'mine');
  s.run('--connect');
  assert.notEqual(fs.readFileSync(s.at('commands/goal.md'), 'utf8'), 'mine');
  s.run('--remove');
  assert.equal(fs.readFileSync(s.at('commands/goal.md'), 'utf8'), 'mine');
});

test('sync updates old files, but leaves edited and deleted ones alone', () => {
  const s = setup(ORIGINAL);
  assert.equal(s.run('--sync').json.connected, false);
  assert.ok(!fs.existsSync(path.join(s.home, 'pulse.js')), 'sync never connects by itself');
  s.run('--connect');
  fs.writeFileSync(path.join(s.home, 'lib', 'hook.js'), '// old');
  fs.writeFileSync(s.at('commands/goal.md'), 'edited');
  fs.unlinkSync(s.at('commands/track.md'));
  s.run('--sync');
  assert.notEqual(fs.readFileSync(path.join(s.home, 'lib', 'hook.js'), 'utf8'), '// old');
  assert.equal(fs.readFileSync(s.at('commands/goal.md'), 'utf8'), 'edited');
  assert.ok(!fs.existsSync(s.at('commands/track.md')));
  s.run('--remove');
  assert.equal(fs.readFileSync(s.at('commands/goal.md'), 'utf8'), 'edited');
});

test('broken settings.json: reported, nothing written', () => {
  const s = setup('{ nope');
  assert.match(s.run('--state').json.error, /not valid JSON/);
  assert.equal(s.run('--connect').status, 1);
  assert.equal(fs.readFileSync(s.file, 'utf8'), '{ nope');
  assert.ok(!fs.existsSync(path.join(s.home, 'pulse.js')));
});

test('no settings.json yet: connect creates it', () => {
  const s = setup(null);
  const r = s.run('--connect').json;
  assert.equal(r.connected, true);
  assert.equal(r.backup, null);
});
