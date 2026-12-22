'use strict';
// The Claude Code hook. Runs for EVERY session on the PC, so:
// - untracked or paused folder: read the registry, exit 0, print nothing;
// - tracked: update the session state (fast), hand slow work to a detached refresher;
// - never throws, never writes to stdout (stdout of some events goes into Claude's context).
const fs = require('fs');
const { files, findProject } = require('./paths');

const WAITING_TYPES = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

function readStdin(timeoutMs = 2000) {
  return new Promise(resolve => {
    if (process.stdin.isTTY) return resolve('');
    let data = '';
    const done = () => resolve(data);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => { data += c; });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
    setTimeout(done, timeoutMs).unref();
  });
}

/** "Claude needs your permission to use Bash" -> "Needs permission · Bash" */
function reasonFrom(p) {
  const msg = String(p.message || '').trim();
  const m = /permission to use (.+?)\.?$/i.exec(msg);
  if (m) return `Needs permission · ${m[1].trim()}`;
  const type = p.notification_type || '';
  if (type === 'permission_prompt') return 'Needs permission';
  if (type.startsWith('elicitation')) return 'Claude asked you a question';
  if (type === 'agent_needs_input') return 'Needs your input';
  return msg.slice(0, 60) || 'Needs you';
}

// Background work that wakes Claude again when it ends: agents, workflows, teammates, cloud
// sessions, MCP tasks. Background shells and monitors are left out: a dev server or a log
// watcher can run all day, and the project would never leave "working".
const AGENT_WORK = /subagent|agent|workflow|teammate|cloud|mcp/i;
const FINISHED = /^(completed?|failed|killed|stopped|cancell?ed|done|error|finished)$/i;

/**
 * Stop input lists the session's in-flight background tasks (`background_tasks`).
 * Returns { count, label } for the agents still running, or null when there are none.
 */
function backgroundWork(p) {
  const list = Array.isArray(p.background_tasks) ? p.background_tasks : [];
  const live = list.filter(t => t && typeof t === 'object'
    && AGENT_WORK.test(String(t.type || '')) && !FINISHED.test(String(t.status || '')));
  if (!live.length) return null;
  const t = live[0];
  const label = String(t.description || t.name || t.agent_type || t.type || '')
    .split(/\r?\n/)[0].replace(/\s+/g, ' ').trim().slice(0, 80);
  return { count: live.length, label };
}

/** Hook event -> change for this session. null = ignore the event. */
function changeFor(p) {
  switch (p.hook_event_name) {
    case 'SessionStart': return { state: p.source === 'compact' ? null : 'idle', refresh: true };
    case 'UserPromptSubmit': return { state: 'working', refresh: true };
    case 'Notification': {
      const type = p.notification_type;
      const waiting = type ? WAITING_TYPES.has(type) : /permission|needs your/i.test(String(p.message || ''));
      if (!waiting) return null;
      const tool = (/permission to use (.+?)\.?$/i.exec(String(p.message || '').trim()) || [])[1] || null;
      return { state: 'waiting', reason: reasonFrom(p), asker: { agent: p.agent_id || null, tool } };
    }
    // inside a subagent (agent_id set) a tool batch shows the session is alive, and clears a
    // permission prompt only when that subagent asked for it (status.js: answeredBy)
    case 'PostToolBatch': return p.agent_id
      ? {
        state: null, onlyIf: ['waiting', 'working'],
        batch: { agent: p.agent_id, tools: (Array.isArray(p.tool_calls) ? p.tool_calls : []).map(c => c && c.tool_name).filter(Boolean) },
      }
      : { state: 'working', onlyIf: ['waiting', 'working'] };
    // the reply ended, but agents still running in the background mean the work goes on
    case 'Stop':
    case 'StopFailure': {
      const background = backgroundWork(p);
      return background
        ? { state: 'working', background, refresh: true }
        : { state: 'done', background: null, refresh: true };
    }
    case 'Interrupt': return { state: 'idle' };
    case 'SessionEnd': return { state: 'idle' };
    default: return null;
  }
}

async function run() {
  // the moment this process started is the closest thing to the event time
  const time = Number(process.env.PULSE_EVENT_TIME) || Math.round(performance.timeOrigin);
  let regText;
  try { regText = fs.readFileSync(files().registry, 'utf8'); } catch { return; } // nothing tracked
  const raw = await readStdin();
  let payload;
  try { payload = JSON.parse(raw); } catch { return; }
  let registry;
  try { registry = JSON.parse(regText.replace(/^\uFEFF/, '')); }
  catch (e) { require('./log').log('error', 'projects.json is not valid JSON; hook skipped'); return; }

  const projects = (registry && Array.isArray(registry.projects)) ? registry.projects : [];
  const sid = payload.session_id || 'unknown';
  // the folder decides first; a session that left its project's folder still belongs to that project
  let project = findProject(projects, payload.cwd || process.cwd());
  const sessions = require('./sessions');
  const boundId = (sessions.read()[sid] || {}).project;
  if (!project && boundId) project = projects.find(p => p.id === boundId) || null;
  if (!project || project.paused) return;

  const change = changeFor(payload);
  if (!change) return;

  try {
    const status = require('./status');
    if (boundId && boundId !== project.id) { // moved into another tracked project: close it in the old one
      const old = projects.find(p => p.id === boundId);
      if (old) status.applyEvent(old, { sessionId: sid, time, state: 'idle' });
    }
    const st = status.applyEvent(project, {
      sessionId: sid, time, state: change.state, reason: change.reason, onlyIf: change.onlyIf,
      background: change.background, asker: change.asker, batch: change.batch,
    });
    if (payload.hook_event_name === 'SessionEnd') { if (boundId) sessions.unbind(sid); }
    else if (st && boundId !== project.id) sessions.bind(sid, project.id);
    if (change.refresh || (st && !st.activity && !st.progress)) require('./refresh').request(project);
  } catch (e) {
    require('./log').log('error', `hook ${payload.hook_event_name} for ${project.id} failed`, e);
  }
}

module.exports = { run, changeFor, reasonFrom, backgroundWork };
