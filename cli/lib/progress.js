'use strict';
// .progress.json in the project root: the goal, the steps the user assigns, and what Claude is doing now.
// % is counted from ticked steps, never guessed.
const fs = require('fs');
const path = require('path');
const { files } = require('./paths');
const { readJsonSafe, writeJsonAtomic, writeAtomic } = require('./fsutil');

const FILE = '.progress.json';
const fileOf = dir => path.join(dir, FILE);

const DEFAULT_PRESETS = {
  website: { goal: 'Website live', steps: ['Mockup', 'Design system', 'Homepage', 'Publish', 'Live'] },
};

const RULE_HEADING = '## Progress tracking';
const RULE_TEXT = 'This project has a goal and steps in `.progress.json`, tracked by Pulse. ' +
  'When you finish a step, run `node ~/.pulse/pulse.js step done`. ' +
  'When you start or finish a piece of work, run `node ~/.pulse/pulse.js task "<what you are doing now>" --next "<what comes after>"`. ' +
  'Record anything blocking with `node ~/.pulse/pulse.js blocker "<text>"`. ' +
  'Never add, remove or rename steps without asking. ' +
  "Don't ask permission for these updates; do them as part of the task.";

/* ---------- reading ---------- */

function normalizeSteps(data) {
  const raw = Array.isArray(data.steps) ? data.steps : Array.isArray(data.milestones) ? data.milestones : [];
  return raw
    .map(s => (typeof s === 'string' ? { name: s, done: false } : s && typeof s === 'object'
      ? { name: String(s.name == null ? '' : s.name).trim(), done: !!s.done, ...(s.doneAt ? { doneAt: s.doneAt } : {}) }
      : null))
    .filter(s => s && s.name);
}

function compute(data) {
  const steps = normalizeSteps(data);
  const total = steps.length;
  const done = steps.filter(s => s.done).length;
  const current = steps.findIndex(s => !s.done);
  let percent = null;
  if (total) percent = Math.round((done / total) * 100);
  else if (typeof data.percent === 'number' && Number.isFinite(data.percent)) percent = Math.max(0, Math.min(100, Math.round(data.percent)));
  return { total, done, current, currentName: current >= 0 ? steps[current].name : null, percent, reached: total > 0 && done === total };
}

/** What goes into the status file: the file's fields, steps normalised, plus `computed`. null when there is no file. */
function forStatus(dir) {
  const r = readJsonSafe(fileOf(dir));
  if (r.missing) return null;
  if (!r.ok || !r.data || typeof r.data !== 'object') return { error: 'Could not read .progress.json: ' + (r.error || 'not an object') };
  const d = r.data;
  const out = { ...d, steps: normalizeSteps(d), blockers: Array.isArray(d.blockers) ? d.blockers : [], computed: compute(d) };
  delete out.milestones;
  return out;
}

function read(dir) {
  const r = readJsonSafe(fileOf(dir));
  if (r.missing) return {};
  if (!r.ok || !r.data || typeof r.data !== 'object') throw new Error('.progress.json is ' + (r.error || 'not an object') + '. Fix it first.');
  return r.data;
}

function write(dir, data) {
  const out = { ...data, steps: normalizeSteps(data), updatedAt: new Date().toISOString() };
  delete out.milestones;
  if (out.steps.length) delete out.percent; // counted from steps from now on
  writeJsonAtomic(fileOf(dir), out);
  return out;
}

/* ---------- presets ---------- */

function presets() {
  const file = files().presets;
  const r = readJsonSafe(file);
  if (r.ok && r.data && typeof r.data === 'object') return r.data;
  if (r.missing) writeJsonAtomic(file, DEFAULT_PRESETS);
  return DEFAULT_PRESETS;
}

/* ---------- goal and steps ---------- */

/** "Homepage live: Mockup, Design system" | "website" (a preset) | "Homepage live" (goal only) */
function parseGoal(text, presetMap = presets()) {
  const t = String(text || '').trim();
  if (!t) return null;
  const preset = Object.entries(presetMap).find(([k]) => k.toLowerCase() === t.toLowerCase());
  if (preset && !t.includes(':')) return { goal: preset[1].goal, steps: [...preset[1].steps], preset: preset[0] };
  const i = t.indexOf(':');
  if (i < 0) return { goal: t, steps: null };
  const steps = t.slice(i + 1).split(/\s*(?:,|;|→|->)\s*/).map(s => s.trim()).filter(Boolean);
  return { goal: t.slice(0, i).trim() || null, steps };
}

/** Set the goal and (optionally) a new step list. Steps that keep their name keep their tick. */
function setGoal(dir, parsed) {
  const data = read(dir);
  if (parsed.goal) data.goal = parsed.goal;
  if (parsed.steps) {
    const old = new Map(normalizeSteps(data).map(s => [s.name.toLowerCase(), s]));
    data.steps = parsed.steps.map(name => {
      const prev = old.get(name.toLowerCase());
      return prev ? { ...prev, name } : { name, done: false };
    });
  }
  return write(dir, data);
}

/**
 * Start a new goal. The current goal and its steps move to `history` (with the date and whether
 * it was reached), and Now / Next / blockers start empty.
 */
function newGoal(dir, parsed) {
  const data = read(dir);
  const old = normalizeSteps(data);
  if (data.goal || old.length) {
    const c = compute(data);
    const history = Array.isArray(data.history) ? data.history : [];
    history.push({ goal: data.goal || null, steps: old, reached: c.reached, endedAt: new Date().toISOString() });
    data.history = history;
  }
  data.goal = parsed.goal || null;
  data.steps = (parsed.steps || []).map(name => ({ name, done: false }));
  data.currentTask = null;
  data.nextTask = null;
  data.blockers = [];
  return write(dir, data);
}

function findStep(steps, which) {
  if (which == null || which === '') return steps.findIndex(s => !s.done);
  const n = Number(which);
  if (Number.isInteger(n) && n >= 1 && n <= steps.length) return n - 1;
  return steps.findIndex(s => s.name.toLowerCase() === String(which).trim().toLowerCase());
}

/** Tick a step (default: the current one). Returns { step, data }. */
function stepDone(dir, which) {
  const data = read(dir);
  const steps = normalizeSteps(data);
  if (!steps.length) throw new Error('No steps yet. Set them with: pulse goal "<goal>: step 1, step 2, ..."');
  const i = findStep(steps, which);
  if (i < 0) throw new Error(which ? `No step called "${which}"` : 'All steps are already done');
  if (!steps[i].done) { steps[i].done = true; steps[i].doneAt = new Date().toISOString(); }
  data.steps = steps;
  return { step: steps[i], index: i, data: write(dir, data) };
}

function stepUndo(dir, which) {
  if (which == null || which === '') throw new Error('Say which step to un-tick, by name or number');
  const data = read(dir);
  const steps = normalizeSteps(data);
  const i = findStep(steps, which);
  if (i < 0) throw new Error(`No step called "${which}"`);
  steps[i].done = false;
  delete steps[i].doneAt;
  data.steps = steps;
  return { step: steps[i], index: i, data: write(dir, data) };
}

/** Add a step (default: at the end). Only when the user asks for it. */
function stepAdd(dir, name, { after, at } = {}) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Say the name of the step to add');
  const data = read(dir);
  const steps = normalizeSteps(data);
  if (steps.some(s => s.name.toLowerCase() === clean.toLowerCase())) throw new Error(`There is already a step called "${clean}"`);
  let i = steps.length;
  if (at != null) {
    const n = Number(at);
    if (!Number.isInteger(n) || n < 1 || n > steps.length + 1) throw new Error(`--at must be 1 to ${steps.length + 1}`);
    i = n - 1;
  } else if (after != null) {
    const j = findStep(steps, after);
    if (j < 0) throw new Error(`No step called "${after}"`);
    i = j + 1;
  }
  steps.splice(i, 0, { name: clean, done: false });
  data.steps = steps;
  return { index: i, step: steps[i], data: write(dir, data) };
}

function stepRemove(dir, which) {
  if (which == null || which === '') throw new Error('Say which step to remove, by name or number');
  const data = read(dir);
  const steps = normalizeSteps(data);
  const i = findStep(steps, which);
  if (i < 0) throw new Error(`No step called "${which}"`);
  const [step] = steps.splice(i, 1);
  data.steps = steps;
  return { index: i, step, data: write(dir, data) };
}

function setTask(dir, now, next, clear) {
  const data = read(dir);
  if (clear) { data.currentTask = null; data.nextTask = null; }
  if (now != null) data.currentTask = now;
  if (next != null) data.nextTask = next;
  return write(dir, data);
}

function blocker(dir, text, clear) {
  const data = read(dir);
  const list = Array.isArray(data.blockers) ? data.blockers : [];
  data.blockers = clear ? [] : text ? [...list.filter(b => b !== text), text] : list;
  return write(dir, data);
}

/* ---------- /track --setup ---------- */

/** Create a starter .progress.json if there is none. Returns 'created' | 'present'. */
function ensureFile(dir) {
  if (fs.existsSync(fileOf(dir))) return 'present';
  writeJsonAtomic(fileOf(dir), { goal: null, steps: [], currentTask: null, nextTask: null, blockers: [], updatedAt: new Date().toISOString() });
  return 'created';
}

/** Add the Progress tracking section to CLAUDE.md once. Never rewrites existing text. 'created' | 'added' | 'present' */
function ensureClaudeRule(dir) {
  const file = path.join(dir, 'CLAUDE.md');
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (text != null && /^#{1,6}[ \t]+Progress tracking[ \t]*$/mi.test(text)) return 'present';
  const eol = text && text.includes('\r\n') ? '\r\n' : '\n';
  const section = [RULE_HEADING, '', RULE_TEXT, ''].join(eol);
  if (text == null || text.trim() === '') { writeAtomic(file, (text || '') + section); return text == null ? 'created' : 'added'; }
  let out = text;
  if (!out.endsWith(eol)) out += eol;
  writeAtomic(file, out + eol + section);
  return 'added';
}

module.exports = {
  FILE, RULE_HEADING, RULE_TEXT, DEFAULT_PRESETS,
  normalizeSteps, compute, forStatus, read, write, presets, parseGoal, setGoal, newGoal,
  stepDone, stepUndo, stepAdd, stepRemove, setTask, blocker, ensureFile, ensureClaudeRule,
};
