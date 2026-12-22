'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox } = require('./helpers');
const progress = require('../lib/progress');

test('track: registry shape, ids, re-track only renames', () => {
  const s = sandbox();
  const a = s.project('My Site');
  const b = path.join(s.root, 'other', 'My Site');
  fs.mkdirSync(b, { recursive: true });
  assert.equal(s.cli(['track', a]).status, 0);
  assert.equal(s.cli(['track', b, '--name', 'My Site']).status, 0);
  const reg = JSON.parse(fs.readFileSync(path.join(s.home, 'projects.json'), 'utf8'));
  assert.deepEqual(reg.projects.map(p => p.id), ['my-site', 'my-site-2']);
  const p = reg.projects[0];
  assert.deepEqual(Object.keys(p).sort(), ['addedAt', 'id', 'name', 'path', 'paused']);
  assert.equal(p.paused, false);
  assert.ok(!Number.isNaN(Date.parse(p.addedAt)));

  const r = s.cli(['track', a.toUpperCase(), '--name', 'Renamed']);
  assert.match(r.stdout, /Already tracked/);
  const reg2 = JSON.parse(fs.readFileSync(path.join(s.home, 'projects.json'), 'utf8'));
  assert.equal(reg2.projects.length, 2);
  assert.equal(reg2.projects[0].name, 'Renamed');
  assert.equal(reg2.projects[0].id, 'my-site', 'id never changes');
});

test('track: a missing folder is an error', () => {
  const s = sandbox();
  const r = s.cli(['track', path.join(s.root, 'nope')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Folder not found/);
});

test('track --setup: starter .progress.json + CLAUDE.md rule, once', () => {
  const s = sandbox();
  const dir = s.project('site');
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Site\r\n\r\nUse Tailwind.\r\n');
  let r = s.cli(['track', '--setup'], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Created \.progress\.json/);
  assert.match(r.stdout, /Added the Progress tracking rule/);
  assert.match(r.stdout, /set a goal/);
  const md = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith('# Site\r\n\r\nUse Tailwind.\r\n\r\n## Progress tracking\r\n\r\n'), 'old text kept, CRLF kept');
  assert.ok(md.includes('node ~/.pulse/pulse.js step done'));

  r = s.cli(['track', '--setup'], { cwd: dir });
  assert.match(r.stdout, /already has the Progress tracking rule/);
  assert.equal(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), md, 'second run changes nothing');
  assert.deepEqual(s.progressOf(dir).steps, []);
});

test('track --setup with no CLAUDE.md creates one', () => {
  const s = sandbox();
  const dir = s.project('fresh');
  s.cli(['track', dir, '--setup']);
  const md = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith(progress.RULE_HEADING + '\n'));
});

test('untrack: registry + status files go, project files stay', () => {
  const s = sandbox();
  const dir = s.project('site');
  s.cli(['track', dir, '--setup']);
  assert.deepEqual(s.statusFiles(), ['site.json']);
  const r = s.cli(['untrack'], { cwd: path.join(dir) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /were not touched/);
  assert.deepEqual(s.statusFiles(), []);
  assert.ok(fs.existsSync(path.join(dir, '.progress.json')));
  assert.ok(fs.existsSync(path.join(dir, 'CLAUDE.md')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.home, 'projects.json'), 'utf8')).projects.length, 0);
  assert.equal(s.cli(['untrack'], { cwd: dir }).status, 1, 'untracking twice is an error');
});

test('list shows state and goal', () => {
  const s = sandbox();
  const dir = s.project('site');
  s.cli(['track', dir, '--setup']);
  s.cli(['goal', 'website'], { cwd: dir });
  s.cli(['step', 'done'], { cwd: dir });
  const out = s.cli(['list']).stdout;
  assert.match(out, /ID\s+NAME\s+STATE\s+GOAL\s+FOLDER/);
  assert.match(out, /site\s+site\s+idle\s+Website live 20%/);
  const json = JSON.parse(s.cli(['list', '--json']).stdout);
  assert.equal(json[0].goal, 'Website live 20%');
});
