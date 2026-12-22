'use strict';
// ~/.pulse/projects.json: the only list of tracked projects.
const fs = require('fs');
const path = require('path');
const { files, norm, findProject } = require('./paths');
const { readJsonSafe, writeJsonAtomic, withLock, rmQuiet } = require('./fsutil');

function load() {
  const r = readJsonSafe(files().registry);
  if (r.missing) return { projects: [] };
  if (!r.ok) throw new Error('projects.json is ' + r.error + '. Fix or delete ' + files().registry);
  const data = r.data && typeof r.data === 'object' ? r.data : {};
  if (!Array.isArray(data.projects)) data.projects = [];
  return data;
}

/** Read, change and save the registry under its lock. fn returns the value to pass back. */
function update(fn) {
  const file = files().registry;
  return withLock(file, () => {
    const reg = load();
    const out = fn(reg);
    writeJsonAtomic(file, reg);
    return out;
  });
}

function slug(s) {
  const out = String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return out || 'project';
}

function uniqueId(reg, base) {
  const taken = new Set(reg.projects.map(p => p.id));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Add a folder. Returns { project, added }. Re-tracking a known folder only updates its name. */
function track(dir, name) {
  const abs = path.resolve(dir);
  let st;
  try { st = fs.statSync(abs); } catch { throw new Error('Folder not found: ' + abs); }
  if (!st.isDirectory()) throw new Error('Not a folder: ' + abs);
  return update(reg => {
    const existing = reg.projects.find(p => norm(p.path) === norm(abs));
    if (existing) {
      if (name) existing.name = name;
      return { project: existing, added: false };
    }
    const display = name || path.basename(abs);
    const project = { id: uniqueId(reg, slug(display)), name: display, path: abs, addedAt: new Date().toISOString(), paused: false };
    reg.projects.push(project);
    return { project, added: true };
  });
}

/** Find by id first, then by folder (the deepest tracked project containing it). */
function resolve(reg, idOrPath) {
  const key = idOrPath || process.cwd();
  return reg.projects.find(p => p.id === key) || findProject(reg.projects, path.resolve(key));
}

function statusFiles(id) {
  const base = path.join(files().statusDir, id + '.json');
  return [base, base + '.lock', base + '.want', base + '.refreshing'];
}

/** Remove from the registry and delete its status files. Never touches the project folder. */
function untrack(idOrPath) {
  const project = update(reg => {
    const p = resolve(reg, idOrPath);
    if (!p) return null;
    reg.projects = reg.projects.filter(x => x !== p);
    return p;
  });
  if (!project) throw new Error('Not a tracked project: ' + (idOrPath || process.cwd()));
  statusFiles(project.id).forEach(rmQuiet);
  // forget which sessions belonged to it
  require('./sessions').update(d => { for (const [sid, v] of Object.entries(d)) if (v && v.project === project.id) delete d[sid]; });
  return project;
}

function setPaused(idOrPath, paused) {
  const project = update(reg => {
    const p = resolve(reg, idOrPath);
    if (p) p.paused = paused;
    return p;
  });
  if (!project) throw new Error('Not a tracked project: ' + (idOrPath || process.cwd()));
  return project;
}

/** The tracked project for a command run inside it (or named with --project). */
function current(idOrPath) {
  const p = resolve(load(), idOrPath);
  if (!p) throw new Error('This folder is not tracked by Pulse. Run: node ~/.pulse/pulse.js track');
  return p;
}

module.exports = { load, update, track, untrack, setPaused, resolve, current, slug, statusFiles };
