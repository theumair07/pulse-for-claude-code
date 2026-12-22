#!/usr/bin/env node
'use strict';
// Pulse CLI and Claude Code hook. Installed to ~/.pulse/pulse.js.
//   node pulse.js hook        <- Claude Code runs this for every hook event (JSON on stdin)
//   node pulse.js <command>   <- see: node pulse.js help

if (process.argv[2] === 'hook') {
  // The hook never fails a Claude Code session: no output, always exit 0.
  require('./lib/hook').run()
    .catch(e => { try { require('./lib/log').log('error', 'hook crashed', e); } catch { /* ignore */ } })
    .finally(() => process.exit(0));
} else {
  try {
    process.exitCode = require('./lib/cli').main(process.argv.slice(2)) || 0;
  } catch (e) {
    process.stderr.write('pulse: ' + e.message + '\n');
    process.exitCode = 1;
  }
}
