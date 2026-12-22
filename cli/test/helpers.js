'use strict';
// Each test gets its own PULSE_HOME and project folders in %TEMP%, so the real ~/.pulse is never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const PULSE = path.join(__dirname, '..', 'pulse.js');
const made = [];

function tmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
}

function sandbox() {
  const home = tmp('pulse-home-');
  const root = tmp('pulse-proj-');
  const env = { ...process.env, PULSE_HOME: home, PULSE_INLINE_REFRESH: '1' };
  const project = name => { const p = path.join(root, name); fs.mkdirSync(p, { recursive: true }); return p; };
  const cli = (args, opts = {}) => spawnSync(process.execPath, [PULSE, ...args], {
    cwd: opts.cwd || root, env: { ...env, ...opts.env }, encoding: 'utf8',
  });
  const hook = (payload, opts = {}) => {
    const t = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [PULSE, 'hook'], {
      input: typeof payload === 'string' ? payload : JSON.stringify(payload), env: { ...env, ...opts.env }, encoding: 'utf8',
    });
    r.ms = Number(process.hrtime.bigint() - t) / 1e6;
    return r;
  };
  const hookAsync = (payload, opts = {}) => new Promise(resolve => {
    const c = spawn(process.execPath, [PULSE, 'hook'], { env: { ...env, ...opts.env } });
    let out = '';
    c.stdout.on('data', d => { out += d; });
    c.on('close', code => resolve({ code, out }));
    c.stdin.end(JSON.stringify(payload));
  });
  const statusOf = id => { try { return JSON.parse(fs.readFileSync(path.join(home, 'status', id + '.json'), 'utf8')); } catch { return null; } };
  const statusFiles = () => { try { return fs.readdirSync(path.join(home, 'status')).filter(f => f.endsWith('.json')); } catch { return []; } };
  const progressOf = dir => JSON.parse(fs.readFileSync(path.join(dir, '.progress.json'), 'utf8'));
  return { home, root, env, project, cli, hook, hookAsync, statusOf, statusFiles, progressOf };
}

/** A hook payload the way Claude Code sends it. */
const ev = (name, cwd, extra = {}) => ({
  session_id: 'sess-1', transcript_path: 'x.jsonl', cwd, permission_mode: 'default', hook_event_name: name, ...extra,
});

process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

module.exports = { sandbox, ev, PULSE };
