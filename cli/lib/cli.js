'use strict';
// pulse.js commands (everything except `hook`).
const fs = require('fs');
const path = require('path');
const registry = require('./registry');
const progress = require('./progress');
const status = require('./status');
const refresh = require('./refresh');
const { files } = require('./paths');

const out = s => process.stdout.write(s + '\n');
const BOOL_FLAGS = new Set(['setup', 'clear', 'hook', 'dry-run', 'json', 'help', 'yes', 'new', 'state', 'connect', 'sync', 'remove', 'purge']);

function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const k = a.slice(2);
    if (BOOL_FLAGS.has(k)) flags[k] = true;
    else { flags[k] = argv[i + 1]; i++; }
  }
  return { pos, flags };
}

const HELP = `Pulse: live status and goals for your tracked Claude Code projects.

Tracking (default folder = the current one):
  pulse track [folder] [--name "Name"] [--setup]   start tracking (--setup adds .progress.json + the CLAUDE.md rule)
  pulse untrack [folder|id]                        stop tracking (project files are never touched)
  pulse pause [folder|id] / pulse resume [folder|id]
  pulse list [--json]                              tracked projects and their state

Goal and steps (run inside a tracked project):
  pulse goal "Homepage live: Mockup, Design system, Homepage, Publish, Live"
  pulse goal website                               use a preset (see: pulse presets)
  pulse goal                                       show the goal and steps
  pulse goal --new "SEO pages live: Research, Briefs, Writing, Publish"   start the next goal (old one kept in history)
  pulse step done [name|number]                    tick a step (default: the current one)
  pulse step undo <name|number>
  pulse step add "name" [--after "step" | --at number]   add a step (default: at the end)
  pulse step remove <name|number>
  pulse task "what I'm doing now" [--next "what comes after"]   (pulse task --clear empties both)
  pulse blocker "text" / pulse blocker --clear
  pulse presets

Other:
  pulse status [id|folder]                         raw status JSON
  pulse refresh [id|folder]
  pulse hook                                       used by Claude Code hooks (reads JSON on stdin)`;

/* ---------- formatting ---------- */

function describe(data) {
  const steps = progress.normalizeSteps(data);
  const c = progress.compute(data);
  const lines = [];
  if (!data.goal && !steps.length) return 'No goal yet. Set one with: pulse goal "<goal>: step 1, step 2, ..." or pulse goal website';
  const where = c.reached ? 'goal reached' : steps.length ? `step ${c.current + 1} of ${c.total}` : 'no steps yet';
  lines.push(`Goal: ${data.goal || '(none)'}  (${c.percent == null ? '-' : c.percent + '%'}, ${where})`);
  const width = Math.max(0, ...steps.map(s => s.name.length));
  steps.forEach((s, i) => {
    const mark = s.done ? '[x]' : i === c.current ? '[>]' : '[ ]';
    const when = s.done && s.doneAt ? new Date(s.doneAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : i === c.current ? 'now' : '';
    lines.push(`  ${mark} ${s.name.padEnd(width)}  ${when}`.trimEnd());
  });
  if (data.currentTask) lines.push(`Now:  ${data.currentTask}`);
  if (data.nextTask) lines.push(`Next: ${data.nextTask}`);
  (Array.isArray(data.blockers) ? data.blockers : []).forEach(b => lines.push(`Blocked: ${b}`));
  return lines.join('\n');
}

function table(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length)));
  return rows.map(r => r.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd()).join('\n');
}

/* ---------- commands ---------- */

function cmdTrack({ pos, flags }) {
  const { project, added } = registry.track(pos[0] || process.cwd(), flags.name);
  const notes = [added ? `Tracking ${project.name} (id: ${project.id})` : `Already tracked: ${project.name} (id: ${project.id})`];
  notes.push(`Folder: ${project.path}`);
  if (flags.setup) {
    const f = progress.ensureFile(project.path);
    const r = progress.ensureClaudeRule(project.path);
    notes.push(f === 'created' ? 'Created .progress.json' : '.progress.json already there, left as it is');
    notes.push({ created: 'Created CLAUDE.md with the Progress tracking rule', added: 'Added the Progress tracking rule to CLAUDE.md', present: 'CLAUDE.md already has the Progress tracking rule' }[r]);
  }
  refresh.refreshNow(project);
  const data = progress.forStatus(project.path);
  if (!data || (!data.goal && !(data.steps || []).length)) notes.push('Next: set a goal, e.g. pulse goal website');
  out(notes.join('\n'));
}

function cmdUntrack({ pos }) {
  const p = registry.untrack(pos[0]);
  out(`Stopped tracking ${p.name}. Its folder, .progress.json and CLAUDE.md were not touched.`);
}

function cmdPause({ pos }, paused) {
  const p = registry.setPaused(pos[0], paused);
  out(paused ? `Paused ${p.name}. Hooks ignore it until: pulse resume` : `Resumed ${p.name}.`);
}

function cmdList({ flags }) {
  const reg = registry.load();
  const rows = reg.projects.map(p => {
    const st = status.read(p.id);
    const c = st && st.progress && st.progress.computed;
    return {
      id: p.id, name: p.name, path: p.path, paused: !!p.paused,
      state: p.paused ? 'paused' : st ? st.state : 'no events yet',
      goal: st && st.progress && st.progress.goal ? `${st.progress.goal} ${c && c.percent != null ? c.percent + '%' : ''}`.trim() : '',
    };
  });
  if (flags.json) return out(JSON.stringify(rows, null, 2));
  if (!rows.length) return out('No projects tracked yet. Run inside a project: pulse track');
  out(table([['ID', 'NAME', 'STATE', 'GOAL', 'FOLDER'], ...rows.map(r => [r.id, r.name, r.state, r.goal || '-', r.path])]));
}

function cmdStatus({ pos }) {
  const p = registry.current(pos[0]);
  out(JSON.stringify(status.read(p.id), null, 2));
}

function cmdRefresh({ pos, flags }) {
  const p = registry.current(pos[0]);
  if (flags.hook) return refresh.runQueued(p);
  refresh.refreshNow(p);
  out(`Refreshed ${p.name}`);
}

/** Commands that change .progress.json run inside a tracked project and refresh its status at once. */
function inProject(flags, fn) {
  const p = registry.current(flags.project);
  const msg = fn(p.path);
  refresh.refreshNow(p);
  out(msg);
}

function cmdGoal({ pos, flags }) {
  const text = pos.join(' ').trim();
  if (!text) {
    const p = registry.current(flags.project);
    return out(describe(progress.read(p.path)));
  }
  inProject(flags, dir => {
    const parsed = progress.parseGoal(text);
    if (flags.new) { // the current goal moves to history; the new one starts with fresh steps
      const data = progress.newGoal(dir, parsed);
      return 'Started a new goal (the previous one is kept in history).\n' + describe(data);
    }
    const data = progress.setGoal(dir, parsed);
    return (parsed.preset ? `Used preset "${parsed.preset}".\n` : '') + describe(data);
  });
}

function cmdStep({ pos, flags }) {
  const [action, ...rest] = pos;
  const which = rest.join(' ').trim();
  if (!['done', 'undo', 'add', 'remove'].includes(action)) {
    throw new Error('Use: pulse step done|undo|add|remove ...  (see: pulse help)');
  }
  if (action === 'add' || action === 'remove') {
    return inProject(flags, dir => {
      const r = action === 'add'
        ? progress.stepAdd(dir, which, { after: flags.after, at: flags.at })
        : progress.stepRemove(dir, which);
      const c = progress.compute(r.data);
      const head = action === 'add' ? `Added step ${r.index + 1}: ${r.step.name}` : `Removed step: ${r.step.name}`;
      return `${head} (${c.done} of ${c.total} done, ${c.percent}%)\n` + describe(r.data);
    });
  }
  inProject(flags, dir => {
    const r = action === 'done' ? progress.stepDone(dir, which) : progress.stepUndo(dir, which);
    const c = progress.compute(r.data);
    if (action === 'undo') return `Un-ticked step ${r.index + 1}: ${r.step.name} (${c.percent}%)`;
    if (c.reached) return `Ticked the last step: ${r.step.name}. Goal reached: ${r.data.goal || 'all steps done'} (100%)`;
    return `Ticked step ${r.index + 1} of ${c.total}: ${r.step.name}. Now on: ${c.currentName} (${c.percent}%)`;
  });
}

function cmdTask({ pos, flags }) {
  const now = pos.join(' ').trim() || null;
  if (now == null && flags.next == null && !flags.clear) throw new Error('Use: pulse task "what I\'m doing now" [--next "what comes after"]  or  pulse task --clear');
  inProject(flags, dir => {
    const d = progress.setTask(dir, now, flags.next == null ? null : String(flags.next), !!flags.clear);
    return `Now: ${d.currentTask || '-'}\nNext: ${d.nextTask || '-'}`;
  });
}

function cmdBlocker({ pos, flags }) {
  const text = pos.join(' ').trim();
  if (!text && !flags.clear) throw new Error('Use: pulse blocker "text"  or  pulse blocker --clear');
  inProject(flags, dir => {
    const d = progress.blocker(dir, text, !!flags.clear);
    return d.blockers.length ? 'Blockers:\n' + d.blockers.map(b => '  ' + b).join('\n') : 'No blockers.';
  });
}

function cmdPresets({ flags }) {
  const p = progress.presets();
  if (flags.json) return out(JSON.stringify(p, null, 2));
  out(Object.entries(p).map(([k, v]) => `${k}: ${v.goal}\n  ${(v.steps || []).join(' > ')}`).join('\n') +
    `\n\nEdit or add presets in ${files().presets}`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  switch (cmd) {
    case undefined: case 'help': case '--help': case '-h': out(HELP); return 0;
    case 'track': cmdTrack(args); return 0;
    case 'untrack': cmdUntrack(args); return 0;
    case 'pause': cmdPause(args, true); return 0;
    case 'resume': cmdPause(args, false); return 0;
    case 'list': cmdList(args); return 0;
    case 'status': cmdStatus(args); return 0;
    case 'refresh': cmdRefresh(args); return 0;
    case 'goal': cmdGoal(args); return 0;
    case 'step': cmdStep(args); return 0;
    case 'task': cmdTask(args); return 0;
    case 'blocker': cmdBlocker(args); return 0;
    case 'presets': cmdPresets(args); return 0;
    case 'install-hooks': case 'uninstall-hooks':
      return require('./settings').main(cmd, args);
    case 'setup': return require('./setup').main(args);
    default: throw new Error(`Unknown command "${cmd}". Run: pulse help`);
  }
}

module.exports = { main, parseArgs, describe };
