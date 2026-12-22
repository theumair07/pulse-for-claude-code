'use strict';
// Errors go to ~/.pulse/pulse.log, never to Claude Code. Rotates to pulse.log.1 at 1 MB.
const fs = require('fs');
const path = require('path');
const { files } = require('./paths');

function log(level, msg, err) {
  try {
    const file = files().log;
    const max = Number(process.env.PULSE_LOG_MAX) || 1024 * 1024;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { if (fs.statSync(file).size >= max) fs.renameSync(file, file + '.1'); } catch { /* no log yet */ }
    const detail = err ? ' :: ' + String((err && err.stack) || err).replace(/\s+/g, ' ') : '';
    fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${msg}${detail}\n`);
  } catch { /* logging must never throw */ }
}

module.exports = { log };
