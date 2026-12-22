'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, ev } = require('./helpers');

function setup() {
  const s = sandbox();
  const tracked = s.project('northwind');
  const untracked = s.project('untracked');
  assert.equal(s.cli(['track', tracked]).status, 0);
  return { ...s, tracked, untracked };
}

test('untracked folder: exit 0, no output, no status file', async t => {
  const s = setup();
  const times = [];
  for (const name of ['SessionStart', 'UserPromptSubmit', 'Notification', 'PostToolBatch', 'Stop', 'SessionEnd']) {
    const r = s.hook(ev(name, s.untracked, { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
    times.push(r.ms);
  }
  assert.deepEqual(s.statusFiles(), ['northwind.json']); // only the tracked project (created by track)
  times.sort((a, b) => a - b);
  t.diagnostic(`untracked hook, whole process incl. Node start: median ${times[3].toFixed(0)} ms, min ${times[0].toFixed(0)} ms`);
});

test('nothing tracked at all: exits before even reading stdin', () => {
  const s = sandbox();
  const r = s.hook(ev('UserPromptSubmit', s.project('x')));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.deepEqual(s.statusFiles(), []);
});

test('events map to states, and the hook prints nothing', () => {
  const s = setup();
  const sub = path.join(s.tracked, 'src');
  fs.mkdirSync(sub);
  const step = (name, extra) => { const r = s.hook(ev(name, sub, extra)); assert.equal(r.status, 0); assert.equal(r.stdout, ''); return s.statusOf('northwind'); };

  assert.equal(step('SessionStart', { source: 'startup' }).state, 'idle');
  assert.equal(step('UserPromptSubmit', { prompt: 'hi' }).state, 'working');

  let st = step('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  assert.equal(st.state, 'waiting');
  assert.equal(st.reason, 'Needs permission · Bash');

  st = step('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  assert.equal(st.state, 'waiting', 'idle_prompt must not change anything');

  st = step('PostToolBatch', { tool_calls: [] });
  assert.equal(st.state, 'working', 'approval -> back to working');
  assert.equal(st.reason, null);

  assert.equal(step('Stop', { stop_hook_active: false }).state, 'done');
  assert.equal(step('PostToolBatch', { tool_calls: [] }).state, 'done', 'a late batch must not reopen a finished turn');
  assert.equal(step('UserPromptSubmit').state, 'working');
  assert.equal(step('Interrupt', { source: 'user', reason: 'stop' }).state, 'idle');
  assert.equal(step('UserPromptSubmit').state, 'working');
  assert.equal(step('StopFailure', { error: 'rate_limit' }).state, 'done');
  assert.equal(step('SessionEnd', { reason: 'prompt_input_exit' }).state, 'idle');
});

test('elicitation and agent input count as waiting', () => {
  const s = setup();
  s.hook(ev('Notification', s.tracked, { notification_type: 'elicitation_dialog', message: 'x' }));
  assert.equal(s.statusOf('northwind').reason, 'Claude asked you a question');
});

test('several sessions: waiting > working > done > idle', () => {
  const s = setup();
  const a = { session_id: 'A' }, b = { session_id: 'B' };
  s.hook(ev('UserPromptSubmit', s.tracked, a));
  s.hook(ev('Stop', s.tracked, b));
  assert.equal(s.statusOf('northwind').state, 'working');
  s.hook(ev('Notification', s.tracked, { ...b, notification_type: 'permission_prompt', message: 'Claude needs your permission to use Edit' }));
  let st = s.statusOf('northwind');
  assert.equal(st.state, 'waiting');
  assert.equal(st.reason, 'Needs permission · Edit');
  assert.deepEqual(Object.keys(st.sessions).sort(), ['A', 'B']);
  s.hook(ev('Stop', s.tracked, b));
  assert.equal(s.statusOf('northwind').state, 'working', 'A is still working');
  s.hook(ev('Stop', s.tracked, a));
  st = s.statusOf('northwind');
  assert.equal(st.state, 'done');
  assert.ok(Date.parse(st.stateSince) > 0);
});

test('background agents still running: the reply ended but the project stays working', () => {
  const s = setup();
  const agent = { id: 't1', type: 'subagent', status: 'running', description: 'Build 8 explainers as drafts\nmore text', agent_type: 'general-purpose' };
  const shell = { id: 't2', type: 'shell', status: 'running', description: 'npm run dev', command: 'npm run dev' };
  s.hook(ev('UserPromptSubmit', s.tracked));

  let st = (s.hook(ev('Stop', s.tracked, { background_tasks: [agent, shell] })), s.statusOf('northwind'));
  assert.equal(st.state, 'working');
  assert.deepEqual(st.background, { count: 1, label: 'Build 8 explainers as drafts' }, 'the dev server does not count');

  // the agent's own tool calls keep the session alive and keep the label
  st = (s.hook(ev('PostToolBatch', s.tracked, { agent_id: 'a1', tool_calls: [] })), s.statusOf('northwind'));
  assert.equal(st.state, 'working');
  assert.equal(st.background.count, 1);

  // the agent finished: Claude wakes up, answers, and this time nothing is left running
  st = (s.hook(ev('Stop', s.tracked, { background_tasks: [{ ...agent, status: 'completed' }, shell] })), s.statusOf('northwind'));
  assert.equal(st.state, 'done');
  assert.equal(st.background, null);

  // only a background shell (dev server, watcher): done as before
  s.hook(ev('UserPromptSubmit', s.tracked));
  assert.equal((s.hook(ev('Stop', s.tracked, { background_tasks: [shell] })), s.statusOf('northwind')).state, 'done');
  // older Claude Code without the field: done as before
  s.hook(ev('UserPromptSubmit', s.tracked));
  assert.equal((s.hook(ev('Stop', s.tracked)), s.statusOf('northwind')).state, 'done');
});

test('workflows and teammates count; several are added up', () => {
  const s = setup();
  s.hook(ev('UserPromptSubmit', s.tracked));
  s.hook(ev('Stop', s.tracked, { background_tasks: [
    { id: 'w', type: 'workflow', status: 'running', name: 'review-changes', description: '' },
    { id: 'm', type: 'teammate', status: 'pending', description: 'Task 2: safety headers' },
    { id: 'x', type: 'monitor', status: 'running', description: 'watch CI' },
  ] }));
  const st = s.statusOf('northwind');
  assert.equal(st.state, 'working');
  assert.deepEqual(st.background, { count: 2, label: 'review-changes' });
});

test("a subagent's tool batch does not clear the main agent's permission prompt", () => {
  const s = setup();
  s.hook(ev('UserPromptSubmit', s.tracked));
  s.hook(ev('Notification', s.tracked, { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));
  s.hook(ev('PostToolBatch', s.tracked, { agent_id: 'a1', tool_calls: [] }));
  assert.equal(s.statusOf('northwind').state, 'waiting');
  s.hook(ev('PostToolBatch', s.tracked, { tool_calls: [] }));
  assert.equal(s.statusOf('northwind').state, 'working', 'the main agent moving on clears it');
});

test("accepting a background agent's permission goes back to working, label kept", () => {
  for (const id of [{ agent_id: 'a1' }, {}]) { // with and without the asker's id in the notification
    const s = setup();
    const send = (name, extra) => { s.hook(ev(name, s.tracked, extra)); return s.statusOf('northwind'); };
    send('UserPromptSubmit');
    send('Stop', { background_tasks: [{ id: 't', type: 'subagent', status: 'running', description: 'Drafts' }] });
    assert.equal(send('Notification', { ...id, notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }).state, 'waiting');
    assert.equal(send('PostToolBatch', { agent_id: 'other', tool_calls: [{ tool_name: 'Read' }] }).state, 'waiting', 'another agent does not clear it');
    const st = send('PostToolBatch', { agent_id: 'a1', tool_calls: [{ tool_name: 'Bash' }] });
    assert.equal(st.state, 'working');
    assert.equal(st.reason, null);
    assert.deepEqual(st.background, { count: 1, label: 'Drafts' });
  }
});

test('an older event arriving late is ignored', () => {
  const s = setup();
  const now = Date.now();
  s.hook(ev('Stop', s.tracked), { env: { PULSE_EVENT_TIME: String(now) } });
  s.hook(ev('UserPromptSubmit', s.tracked), { env: { PULSE_EVENT_TIME: String(now - 500) } });
  assert.equal(s.statusOf('northwind').state, 'done');
});

test('paused project: hooks change nothing; resume brings it back', () => {
  const s = setup();
  s.hook(ev('UserPromptSubmit', s.tracked));
  assert.equal(s.cli(['pause', s.tracked]).status, 0);
  s.hook(ev('Stop', s.tracked));
  assert.equal(s.statusOf('northwind').state, 'working');
  assert.equal(s.cli(['resume', 'northwind']).status, 0);
  s.hook(ev('Stop', s.tracked));
  assert.equal(s.statusOf('northwind').state, 'done');
});

test('a session that leaves its project folder still updates that project', () => {
  const s = setup();
  s.hook(ev('UserPromptSubmit', s.tracked, { session_id: 'roam' }));
  assert.equal(s.statusOf('northwind').state, 'working');
  // Claude cd's to an untracked folder; the turn ends there
  s.hook(ev('Stop', s.untracked, { session_id: 'roam' }));
  assert.equal(s.statusOf('northwind').state, 'done', 'not stuck on working');
  s.hook(ev('SessionEnd', s.untracked, { session_id: 'roam' }));
  assert.equal(s.statusOf('northwind').state, 'idle');
  // after SessionEnd the binding is gone: a new event from outside changes nothing
  s.hook(ev('UserPromptSubmit', s.untracked, { session_id: 'roam' }));
  assert.equal(s.statusOf('northwind').state, 'idle');
  // a session that never touched a tracked project is never bound
  s.hook(ev('UserPromptSubmit', s.untracked, { session_id: 'stranger' }));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(s.home, 'sessions.json'), 'utf8'))), []);
});

test('untrack also forgets the sessions that belonged to the project', () => {
  const s = setup();
  s.hook(ev('UserPromptSubmit', s.tracked, { session_id: 'keep-me-out' }));
  assert.ok(JSON.parse(fs.readFileSync(path.join(s.home, 'sessions.json'), 'utf8'))['keep-me-out']);
  s.cli(['untrack', 'northwind']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.home, 'sessions.json'), 'utf8')), {});
});

test('a session moving into another tracked project is closed in the old one', () => {
  const s = setup();
  const other = s.project('other-site');
  s.cli(['track', other]);
  s.hook(ev('UserPromptSubmit', s.tracked, { session_id: 'mover' }));
  s.hook(ev('UserPromptSubmit', other, { session_id: 'mover' }));
  assert.equal(s.statusOf('northwind').sessions.mover.state, 'idle');
  assert.equal(s.statusOf('northwind').state, 'idle');
  assert.equal(s.statusOf('other-site').state, 'working');
});

test('10 sessions at the same moment: none lost (lock works)', async () => {
  const s = setup();
  const runs = Array.from({ length: 10 }, (_, i) => s.hookAsync(ev('UserPromptSubmit', s.tracked, { session_id: 'S' + i })));
  const res = await Promise.all(runs);
  res.forEach(r => { assert.equal(r.code, 0); assert.equal(r.out, ''); });
  const st = s.statusOf('northwind');
  assert.equal(Object.keys(st.sessions).length, 10);
  assert.equal(st.state, 'working');
  assert.deepEqual(fs.readdirSync(path.join(s.home, 'status')).filter(f => /\.(lock|tmp)$/.test(f)), [], 'no lock or temp files left');
});

test('broken projects.json or broken stdin: silent exit 0, error logged', () => {
  const s = setup();
  let r = s.hook('this is not json');
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
  fs.writeFileSync(path.join(s.home, 'projects.json'), '{ broken');
  r = s.hook(ev('UserPromptSubmit', s.tracked));
  assert.equal(r.status, 0); assert.equal(r.stdout, ''); assert.equal(r.stderr, '');
  assert.match(fs.readFileSync(path.join(s.home, 'pulse.log'), 'utf8'), /projects\.json is not valid JSON/);
});

test('detached refresh (the real path) fills progress and activity', async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.tracked, 'index.html'), '<h1>hi</h1>');
  const env = { PULSE_INLINE_REFRESH: '0' };
  fs.rmSync(path.join(s.home, 'status', 'northwind.json'));
  s.hook(ev('UserPromptSubmit', s.tracked), { env });
  let st;
  for (let i = 0; i < 40; i++) { // up to ~4 s
    st = s.statusOf('northwind');
    if (st && st.activity) break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.equal(st.state, 'working');
  assert.equal(st.activity.lastEditedFile, 'index.html');
});
