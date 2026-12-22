'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sandbox, ev } = require('./helpers');
const { scan, level } = require('../lib/scan');

const touch = (file, msAgo) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  const t = new Date(Date.now() - msAgo);
  fs.utimesSync(file, t, t);
};

test('scan: newest file, files changed today, skipped folders', () => {
  const s = sandbox();
  const dir = s.project('site');
  touch(path.join(dir, 'old.css'), 5 * 86400e3);
  touch(path.join(dir, 'src', 'app.js'), 60e3);
  touch(path.join(dir, 'node_modules', 'pkg', 'index.js'), 0);
  touch(path.join(dir, 'wp-content', 'uploads', 'photo.jpg'), 0);
  touch(path.join(dir, 'dist', 'bundle.js'), 0);
  touch(path.join(dir, '.git', 'HEAD'), 0);
  touch(path.join(dir, '.progress.json'), 0);
  const a = scan(dir);
  assert.equal(a.lastEditedFile, 'src/app.js');
  assert.equal(a.filesChangedToday, 1);
  assert.equal(a.level, 'active');
});

test('scan: out of time -> undefined (keep the old values)', () => {
  const s = sandbox();
  const dir = s.project('big');
  for (let i = 0; i < 50; i++) touch(path.join(dir, `d${i}`, 'f.txt'), 0);
  assert.equal(scan(dir, { budgetMs: -1 }), undefined);
});

test('level: active < 1 h, quiet < 3 days, then stale', () => {
  const now = Date.now();
  assert.equal(level(now - 10 * 60e3, now), 'active');
  assert.equal(level(now - 2 * 86400e3, now), 'quiet');
  assert.equal(level(now - 4 * 86400e3, now), 'stale');
  assert.equal(level(0, now), 'stale');
});

test('git: branch + uncommitted with a repo, null without one, null when git is missing', () => {
  const s = sandbox();
  const withGit = s.project('with-git');
  const noGit = s.project('no-git');
  const g = (...a) => execFileSync('git', ['-C', withGit, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(withGit, 'a.txt'), '1');
  g('add', '.'); g('commit', '-q', '-m', 'one');
  fs.writeFileSync(path.join(withGit, 'a.txt'), '2');
  fs.writeFileSync(path.join(withGit, 'b.txt'), 'new');
  s.cli(['track', withGit]); s.cli(['track', noGit]);
  assert.deepEqual(s.statusOf('with-git').git, { branch: 'main', uncommitted: 2 });
  assert.equal(s.statusOf('no-git').git, null);

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
  env.Path = 'C:\\nonexistent';
  const r = require('child_process').spawnSync(process.execPath, [require('./helpers').PULSE, 'refresh', 'with-git'], { env: { ...env, PULSE_HOME: s.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(s.statusOf('with-git').git, null, 'git not installed -> null, no error');
});

test('git: brand-new repo with no commits still shows the branch', () => {
  const s = sandbox();
  const dir = s.project('fresh');
  execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
  s.cli(['track', dir]);
  assert.equal(s.statusOf('fresh').git.branch, 'main');
});

test('log rotates at the size limit', () => {
  const s = sandbox();
  const dir = s.project('p');
  s.cli(['track', dir]);
  fs.writeFileSync(path.join(s.home, 'projects.json'), '{ broken');
  const env = { PULSE_LOG_MAX: '200' };
  for (let i = 0; i < 6; i++) s.hook(ev('UserPromptSubmit', dir), { env });
  assert.ok(fs.existsSync(path.join(s.home, 'pulse.log.1')), 'rotated file exists');
  assert.ok(fs.statSync(path.join(s.home, 'pulse.log')).size < 400);
});
