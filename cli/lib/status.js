'use strict';
// ~/.pulse/status/<id>.json: what the widget reads. Hooks change the session states;
// refresh fills progress, activity and git. Both write under the same lock.
const path = require('path');
const { files, iso } = require('./paths');
const { readJsonSafe, writeJsonAtomic, withLock } = require('./fsutil');

const PRIORITY = { idle: 1, done: 2, working: 3, waiting: 4 };
const DAY = 24 * 60 * 60 * 1000;

const fileOf = id => path.join(files().statusDir, id + '.json');

function read(id) {
  const r = readJsonSafe(fileOf(id));
  return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
}

function blank(project, now) {
  return {
    id: project.id, name: project.name, path: project.path,
    state: 'idle', stateSince: iso(now), lastEvent: null, reason: null,
    sessions: {}, progress: null, activity: null, git: null, updatedAt: iso(now),
  };
}

/**
 * Project state = the highest session state; reason = the newest waiting session's reason;
 * background = agents still running for working sessions whose reply already ended.
 */
function recompute(st, now) {
  let best = 'idle', reason = null, reasonAt = -1, last = st.lastEvent ? Date.parse(st.lastEvent) : 0;
  let bgCount = 0, bgLabel = '', bgAt = -1;
  for (const s of Object.values(st.sessions)) {
    const t = Date.parse(s.lastEvent) || 0;
    if ((PRIORITY[s.state] || 0) > PRIORITY[best]) best = s.state;
    if (s.state === 'waiting' && t > reasonAt) { reason = s.reason || null; reasonAt = t; }
    if (s.state === 'working' && s.background && s.background.count > 0) {
      bgCount += s.background.count;
      if (t > bgAt) { bgLabel = s.background.label || ''; bgAt = t; }
    }
    if (t > last) last = t;
  }
  if (best !== st.state) { st.state = best; st.stateSince = iso(now); }
  st.reason = best === 'waiting' ? reason : null;
  st.background = best === 'working' && bgCount > 0 ? { count: bgCount, label: bgLabel } : null;
  st.lastEvent = iso(last || now);
}

function prune(st, now) {
  for (const [id, s] of Object.entries(st.sessions)) {
    const age = now - (Date.parse(s.lastEvent) || 0);
    if ((s.state === 'idle' && age > DAY) || age > 7 * DAY) delete st.sessions[id];
  }
}

/**
 * Did this subagent's finished tool batch answer the prompt the session is waiting on?
 * Notifications don't always say which agent asked; then the tool name decides.
 */
function answeredBy(asker, batch) {
  if (asker && asker.agent) return asker.agent === batch.agent;
  return !!(asker && asker.tool) && batch.tools.includes(asker.tool);
}

/**
 * Apply one hook event for one session.
 * ev: { sessionId, time, state (null = keep, or idle for a new session), reason, onlyIf: [states],
 *       asker: {agent, tool} (who a waiting prompt came from), batch: {agent, tools} (a subagent's batch),
 *       background: {count, label} | null (null = none) | undefined (keep while still working) }
 * Returns the new status, or null when nothing changed (older event, or onlyIf not met).
 */
function applyEvent(project, ev) {
  const file = fileOf(project.id);
  return withLock(file, () => {
    const st = read(project.id) || blank(project, ev.time);
    st.id = project.id; st.name = project.name; st.path = project.path;
    if (!st.sessions || typeof st.sessions !== 'object') st.sessions = {};
    const sid = ev.sessionId || 'unknown';
    const prev = st.sessions[sid];
    if (prev && (Date.parse(prev.lastEvent) || 0) > ev.time) return null; // a newer event already landed
    if (ev.onlyIf && !(prev && ev.onlyIf.includes(prev.state))) return null;
    let state = ev.state || (prev ? prev.state : 'idle');
    if (ev.batch && prev && prev.state === 'waiting') {
      if (!answeredBy(prev.asker, ev.batch)) return null; // someone else's prompt is still open
      state = 'working';
    }
    const next = { state, lastEvent: iso(ev.time) };
    if (state === 'waiting') {
      next.reason = ev.reason || (prev && prev.reason) || null;
      const asker = ev.asker || (prev && prev.asker);
      if (asker) next.asker = asker;
    }
    if (state === 'working' || state === 'waiting') { // kept through a prompt, so the label returns after it
      const bg = ev.background !== undefined ? ev.background : (prev ? prev.background : null);
      if (bg && bg.count > 0) next.background = bg;
    }
    st.sessions[sid] = next;
    prune(st, ev.time);
    recompute(st, ev.time);
    st.updatedAt = iso(Date.now());
    writeJsonAtomic(file, st);
    return st;
  });
}

/** Replace progress / activity / git. activity === undefined keeps the old value (scan timed out). */
function applyRefresh(project, { progress, activity, git }) {
  const file = fileOf(project.id);
  return withLock(file, () => {
    const now = Date.now();
    const st = read(project.id) || blank(project, now);
    st.id = project.id; st.name = project.name; st.path = project.path;
    st.progress = progress;
    if (activity !== undefined) st.activity = activity;
    st.git = git;
    st.updatedAt = iso(now);
    writeJsonAtomic(file, st);
    return st;
  });
}

module.exports = { read, applyEvent, applyRefresh, fileOf, PRIORITY };
