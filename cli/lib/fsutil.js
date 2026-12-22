'use strict';
// Small file helpers: safe JSON reads, atomic writes (temp file + rename), lock files.
const fs = require('fs');
const path = require('path');

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, Math.round(ms)));
const stripBom = s => s.replace(/^\uFEFF/, '');

/** { ok:true, data } | { ok:false, missing:true } | { ok:false, error } */
function readJsonSafe(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? { ok: false, missing: true } : { ok: false, error: e.message }; }
  try { return { ok: true, data: JSON.parse(stripBom(text)) }; }
  catch (e) { return { ok: false, error: 'not valid JSON (' + e.message + ')' }; }
}

/** Write via a temp file and rename, so a reader never sees half a file. Retries while Windows holds the target. */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (i >= 25 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        try { fs.unlinkSync(tmp); } catch { /* already gone */ }
        throw e;
      }
      sleepSync(5 + i * 4);
    }
  }
}
const writeJsonAtomic = (file, obj) => writeAtomic(file, JSON.stringify(obj, null, 2) + '\n');

/** Run fn while holding `<target>.lock`. A lock older than `stale` ms is treated as left over and removed. */
function withLock(target, fn, { timeout = 4000, stale = 5000 } = {}) {
  const lock = target + '.lock';
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const start = Date.now();
  let fd;
  for (;;) {
    try { fd = fs.openSync(lock, 'wx'); break; }
    catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > stale) { fs.unlinkSync(lock); continue; }
      } catch { /* the holder just released it */ }
      if (Date.now() - start > timeout) throw new Error('timed out waiting for ' + path.basename(lock));
      sleepSync(6 + Math.random() * 10);
    }
  }
  try {
    try { fs.writeSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
    return fn();
  } finally {
    try { fs.unlinkSync(lock); } catch { /* fine */ }
  }
}

const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const rmQuiet = file => { try { fs.unlinkSync(file); } catch { /* not there */ } };

module.exports = { readJsonSafe, writeAtomic, writeJsonAtomic, withLock, sleepSync, mtime, rmQuiet, stripBom };
