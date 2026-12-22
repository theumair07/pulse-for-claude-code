'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox } = require('./helpers');
const progress = require('../lib/progress');

function tracked() {
  const s = sandbox();
  const dir = s.project('northwind');
  assert.equal(s.cli(['track', dir, '--setup']).status, 0);
  const run = (...args) => {
    const r = s.cli(args, { cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  return { ...s, dir, run };
}

test('parseGoal: "goal: steps", preset, goal only, other separators', () => {
  const presets = { website: { goal: 'Website live', steps: ['Mockup', 'Live'] } };
  assert.deepEqual(progress.parseGoal('Homepage live: Mockup, Design system ,Homepage', presets),
    { goal: 'Homepage live', steps: ['Mockup', 'Design system', 'Homepage'] });
  assert.deepEqual(progress.parseGoal('Website', presets), { goal: 'Website live', steps: ['Mockup', 'Live'], preset: 'website' });
  assert.deepEqual(progress.parseGoal('Beta live', presets), { goal: 'Beta live', steps: null });
  assert.deepEqual(progress.parseGoal('Go live: A -> B → C; D', presets).steps, ['A', 'B', 'C', 'D']);
});

test('pulse goal sets goal + steps; % is counted from ticked steps', s0 => {
  const s = tracked();
  const out = s.run('goal', 'Homepage live: Mockup, Design system, Homepage, Publish, Live');
  assert.match(out, /Goal: Homepage live {2}\(0%, step 1 of 5\)/);
  let st = s.statusOf('northwind');
  assert.equal(st.progress.goal, 'Homepage live');
  assert.deepEqual(st.progress.computed, { total: 5, done: 0, current: 0, currentName: 'Mockup', percent: 0, reached: false });

  assert.match(s.run('step', 'done'), /Ticked step 1 of 5: Mockup\. Now on: Design system \(20%\)/);
  assert.match(s.run('step', 'done', 'Design', 'system'), /Ticked step 2 of 5: Design system\. Now on: Homepage \(40%\)/);
  st = s.statusOf('northwind');
  assert.equal(st.progress.computed.percent, 40, 'status file updated at once, not at turn end');
  assert.ok(st.progress.steps[0].doneAt);

  assert.match(s.run('step', 'undo', '2'), /Un-ticked step 2: Design system \(20%\)/);
  s.run('step', 'done', '2');
  s.run('step', 'done'); s.run('step', 'done'); // Homepage, Publish
  assert.match(s.run('step', 'done'), /Ticked the last step: Live\. Goal reached: Homepage live \(100%\)/);
  st = s.statusOf('northwind');
  assert.equal(st.progress.computed.reached, true);
  assert.equal(st.progress.computed.current, -1);

  const r = s.cli(['step', 'done'], { cwd: s.dir });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /All steps are already done/);
});

test('preset "website" and changing steps keeps ticks by name', () => {
  const s = tracked();
  assert.match(s.run('goal', 'website'), /Used preset "website"[\s\S]*Goal: Website live/);
  s.run('step', 'done'); // Mockup
  s.run('goal', 'Homepage live: Mockup, Design system, Homepage, Inner pages, Publish, Live');
  const d = s.progressOf(s.dir);
  assert.equal(d.goal, 'Homepage live');
  assert.equal(d.steps.length, 6);
  assert.equal(d.steps[0].done, true, 'Mockup keeps its tick');
  assert.equal(d.steps[3].name, 'Inner pages');
  s.run('goal', 'Store live'); // goal only: steps stay
  assert.equal(s.progressOf(s.dir).steps.length, 6);
  assert.ok(fs.existsSync(path.join(s.home, 'presets.json')), 'presets file created on first use');
});

test('step add / remove: at the end, after a step, at a number; ticks stay', () => {
  const s = tracked();
  s.run('goal', 'Homepage live: Mockup, Homepage, Live');
  s.run('step', 'done'); // Mockup
  assert.match(s.run('step', 'add', 'Design', 'system', '--after', 'Mockup'), /Added step 2: Design system \(1 of 4 done, 25%\)/);
  s.run('step', 'add', 'Publish', '--at', '4');
  s.run('step', 'add', 'Thank you page');
  let names = s.progressOf(s.dir).steps.map(x => x.name);
  assert.deepEqual(names, ['Mockup', 'Design system', 'Homepage', 'Publish', 'Live', 'Thank you page']);
  assert.equal(s.progressOf(s.dir).steps[0].done, true);
  assert.match(s.run('step', 'remove', 'Thank you page'), /Removed step: Thank you page/);
  names = s.progressOf(s.dir).steps.map(x => x.name);
  assert.deepEqual(names, ['Mockup', 'Design system', 'Homepage', 'Publish', 'Live']);
  assert.equal(s.statusOf('northwind').progress.computed.percent, 20);
  const dup = s.cli(['step', 'add', 'mockup'], { cwd: s.dir });
  assert.equal(dup.status, 1);
  assert.match(dup.stderr, /already a step called "mockup"/);
});

test('task, next, blockers', () => {
  const s = tracked();
  s.run('goal', 'website');
  assert.match(s.run('task', 'Hero section layout', '--next', 'Footer template'), /Now: Hero section layout\nNext: Footer template/);
  s.run('blocker', 'Waiting on client logo');
  let st = s.statusOf('northwind');
  assert.equal(st.progress.currentTask, 'Hero section layout');
  assert.deepEqual(st.progress.blockers, ['Waiting on client logo']);
  assert.match(s.run('blocker', '--clear'), /No blockers/);
  st = s.statusOf('northwind');
  assert.deepEqual(st.progress.blockers, []);
  assert.match(s.run('goal'), /\[>\] Mockup +now[\s\S]*Now: {2}Hero section/);
});

test('goal --new: the reached goal goes to history, the next one starts fresh', () => {
  const s = tracked();
  s.run('goal', 'Homepage live: Mockup, Live');
  s.run('step', 'done'); s.run('step', 'done');
  s.run('task', 'Final QA', '--next', 'Announce');
  s.run('blocker', 'Old blocker');
  assert.match(s.run('goal', '--new', 'SEO pages live: Research, Briefs, Writing'), /Started a new goal[\s\S]*Goal: SEO pages live {2}\(0%, step 1 of 3\)/);
  const d = s.progressOf(s.dir);
  assert.deepEqual(d.steps.map(x => [x.name, x.done]), [['Research', false], ['Briefs', false], ['Writing', false]]);
  assert.equal(d.currentTask, null);
  assert.deepEqual(d.blockers, []);
  assert.equal(d.history.length, 1);
  assert.equal(d.history[0].goal, 'Homepage live');
  assert.equal(d.history[0].reached, true);
  assert.equal(d.history[0].steps.length, 2);
  assert.equal(s.statusOf('northwind').progress.computed.percent, 0);
  s.run('goal', '--new', 'website'); // a preset works too
  assert.equal(s.progressOf(s.dir).history.length, 2);
  assert.equal(s.progressOf(s.dir).steps.length, 5);
});

test('task --clear and presets --json', () => {
  const s = tracked();
  s.run('task', 'Hero', '--next', 'Footer');
  assert.match(s.run('task', '--clear'), /Now: -\nNext: -/);
  assert.equal(s.progressOf(s.dir).currentTask, null);
  const p = JSON.parse(s.run('presets', '--json'));
  assert.deepEqual(p.website.steps, ['Mockup', 'Design system', 'Homepage', 'Publish', 'Live']);
});

test('old files with "milestones" and "percent" still work', () => {
  const s = tracked();
  fs.writeFileSync(path.join(s.dir, '.progress.json'), JSON.stringify({
    phase: 'Build', percent: 60, currentTask: 'LGS calculator template',
    milestones: [{ name: 'Setup', done: true }, { name: 'Templates', done: false }],
  }));
  s.cli(['refresh'], { cwd: s.dir });
  let c = s.statusOf('northwind').progress.computed;
  assert.deepEqual([c.total, c.done, c.percent], [2, 1, 50], 'steps beat the guessed percent');
  fs.writeFileSync(path.join(s.dir, '.progress.json'), JSON.stringify({ percent: 60 }));
  s.cli(['refresh'], { cwd: s.dir });
  c = s.statusOf('northwind').progress.computed;
  assert.equal(c.percent, 60, 'no steps: the old percent is shown');
});

test('a broken .progress.json shows an error instead of crashing', () => {
  const s = tracked();
  fs.writeFileSync(path.join(s.dir, '.progress.json'), '{ nope');
  assert.equal(s.cli(['refresh'], { cwd: s.dir }).status, 0);
  assert.match(s.statusOf('northwind').progress.error, /Could not read \.progress\.json/);
  const r = s.cli(['step', 'done'], { cwd: s.dir });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Fix it first/);
});

test('goal commands outside a tracked project say so', () => {
  const s = sandbox();
  const r = s.cli(['goal', 'website'], { cwd: s.project('nope') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not tracked by Pulse/);
});
