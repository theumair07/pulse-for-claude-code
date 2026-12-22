'use strict';
// Fill a project's status with progress, file activity and git. Slow parts run outside the lock.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const status = require('./status');
const progress = require('./progress');
const { scan } = require('./scan');
const git = require('./git');
const { mtime, rmQuiet } = require('./fsutil');
const { log } = require('./log');

function refreshNow(project) {
  const prog = progress.forStatus(project.path);
  const activity = scan(project.path); // undefined = budget ran out, keep the old values
  const g = git.info(project.path);
  return status.applyRefresh(project, { progress: prog, activity, git: g });
}

const wantFile = id => status.fileOf(id) + '.want';
const runningFile = id => status.fileOf(id) + '.refreshing';

function claim(file) {
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; }
  catch (e) {
    if (e.code !== 'EEXIST') return false;
    if (Date.now() - mtime(file) > 15000) { rmQuiet(file); return claim(file); } // left over by a crash
    return false;
  }
}

/**
 * Called by hooks. Marks a refresh as wanted and starts one detached refresher unless one
 * is already running; the running one repeats once more if a new request came in meanwhile.
 */
function request(project) {
  if (process.env.PULSE_INLINE_REFRESH === '1') { refreshNow(project); return; }
  fs.mkdirSync(path.dirname(wantFile(project.id)), { recursive: true });
  fs.writeFileSync(wantFile(project.id), String(Date.now()));
  if (fs.existsSync(runningFile(project.id)) && Date.now() - mtime(runningFile(project.id)) < 15000) return;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'pulse.js'), 'refresh', project.id, '--hook'], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', e => log('error', 'could not start refresh for ' + project.id, e));
  child.unref();
}

/** The detached refresher: trailing debounce, at most 4 passes. */
function runQueued(project) {
  if (!claim(runningFile(project.id))) return;
  try {
    let started = 0;
    for (let pass = 0; pass < 4; pass++) {
      started = Date.now();
      refreshNow(project);
      if (mtime(wantFile(project.id)) < started) break;
    }
    if (mtime(wantFile(project.id)) < started) rmQuiet(wantFile(project.id)); // nothing new was asked for
  } finally {
    rmQuiet(runningFile(project.id));
  }
}

module.exports = { refreshNow, request, runQueued };
